#!/usr/bin/env node
// securepayapi mcp
//
// The securepayAPI documentation as a local MCP server over stdio, for clients
// that start a command instead of connecting to a URL. It is a bridge: every
// message goes to the public docs server (https://doc.securepayapi.com/mcp),
// so the tools and the pages are the same ones, always current.
//
// Read-only. It takes no API key, creates no payment and reads nothing from
// this computer. Standard output carries the protocol only; anything for a
// person goes to standard error.
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const { VERSION } = createRequire(import.meta.url)('./index.cjs');
export const DOCS_MCP_URL = 'https://doc.securepayapi.com/mcp';
const TIMEOUT_MS = 30000;
const VERSION_META = 'io.modelcontextprotocol/protocolVersion';

const USAGE = `securepayapi ${VERSION}

Usage:
  securepayapi mcp     The securepayAPI docs as an MCP server over stdio
                       (read-only, no API key). In an MCP client:
                         { "command": "npx", "args": ["-y", "securepayapi", "mcp"] }

The same server over HTTP, with nothing to install: ${DOCS_MCP_URL}
Docs: https://doc.securepayapi.com
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** A request waits for an answer; a notification (no id) does not. */
const wantsAnswer = (m) => isObject(m) && typeof m.method === 'string' && m.id !== undefined && m.id !== null;
const failure = (id, message) => ({ jsonrpc: '2.0', id, error: { code: -32603, message } });

/**
 * Carries MCP messages between a stdio client and the docs server.
 * `handle(line)` resolves to the lines to write back (none for a notification).
 */
export function createBridge({ url = DOCS_MCP_URL, fetch = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  // The revision agreed at `initialize`, named on every later request as the
  // HTTP transport asks. A client of the newest revision names it in each
  // message instead, and then the message speaks for itself.
  let agreed = '';

  async function handle(line) {
    const text = String(line).trim();
    if (!text) return [];
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      return [JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the line is not JSON.' } })];
    }
    const list = Array.isArray(message) ? message : [message];
    const waiting = list.filter(wantsAnswer);
    const fail = (why) => waiting.map((m) => JSON.stringify(failure(m.id, why)));

    const first = list[0];
    const named = isObject(first) && isObject(first.params) && isObject(first.params._meta) && typeof first.params._meta[VERSION_META] === 'string';
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': `securepayapi-node/${VERSION} mcp` };
    if (agreed && !named && !(isObject(first) && first.method === 'initialize')) headers['MCP-Protocol-Version'] = agreed;

    let response;
    let body;
    try {
      response = await fetch(url, { method: 'POST', headers, body: text, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      body = await response.text();
    } catch (err) {
      const why = err && err.name === 'TimeoutError' ? 'timed out' : (err && err.cause && err.cause.code) || (err && err.message) || 'failed';
      return fail(`The securepayAPI docs server could not be reached (${why}). The docs are also at https://doc.securepayapi.com`);
    }
    if (!body.trim()) return waiting.length && !response.ok ? fail(`The securepayAPI docs server answered ${response.status}.`) : [];

    let answer;
    try {
      answer = JSON.parse(body);
    } catch {
      return fail(`The securepayAPI docs server answered ${response.status} with something that is not JSON.`);
    }
    const answers = Array.isArray(answer) ? answer : [answer];
    for (const a of answers) {
      if (isObject(a) && isObject(a.result) && typeof a.result.protocolVersion === 'string' && list.some((m) => isObject(m) && m.method === 'initialize' && m.id === a.id)) agreed = a.result.protocolVersion;
    }
    // One line per message: stdio has no batches in the revisions that dropped them.
    return answers.filter(isObject).map((a) => JSON.stringify(a));
  }

  return { handle };
}

/** Runs the bridge on this process's standard input and output until input ends. */
export async function runMcp({ input = process.stdin, output = process.stdout, ...options } = {}) {
  const bridge = createBridge(options);
  const pending = new Set();
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    // Not awaited here: a slow answer must not hold up the messages behind it.
    const work = bridge.handle(line).then((out) => {
      for (const one of out) output.write(one + '\n');
    });
    pending.add(work);
    work.finally(() => pending.delete(work));
  }
  await Promise.allSettled([...pending]);
}

async function main(argv) {
  const command = argv[0];
  if (command === 'mcp') return runMcp();
  if (command === '--version' || command === '-v') return void process.stdout.write(VERSION + '\n');
  const known = command === undefined || command === 'help' || command === '--help' || command === '-h';
  (known ? process.stdout : process.stderr).write(known ? USAGE : `Unknown command: ${command}\n\n${USAGE}`);
  if (!known) process.exitCode = 2;
}

/** Started as a program, not imported. npm starts it through a link in
 *  node_modules/.bin, so the path is resolved before it is compared. */
function isMain() {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isMain()) {
  main(process.argv.slice(2)).catch((err) => {
    process.stderr.write(`securepayapi: ${(err && err.message) || err}\n`);
    process.exitCode = 1;
  });
}

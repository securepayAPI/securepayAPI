'use strict';
// securepayapi: a thin server-side client for the securepayAPI checkout API.
// No dependencies; needs Node 18+ (global fetch). Field names are the API's own
// (notify_url, externalid, client_secret): nothing is renamed, so the docs at
// https://doc.securepayapi.com and AGENTS.md in this package apply as written.

const BASE_URL = 'https://checkout.securepayapi.com';
const VERSION = '0.3.0';
const MAX_TIMER_MS = 2147483647;

class SecurePayAPIError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, type?: string, code?: string, raw?: unknown }} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'SecurePayAPIError';
    this.status = info.status || 0; // HTTP status; 0 = no answer was received
    this.type = info.type || 'client';
    this.code = info.code || 'unknown';
    this.raw = info.raw;
  }
}

class SecurePayAPI {
  // Private, so that logging or serialising the client never prints the key.
  #key;
  #base;
  #timeout;
  #fetch;

  /**
   * @param {string} secretKey  sp_secret_... (server only)
   * @param {{ mode: 'live'|'sandbox', baseUrl?: string, timeoutMs?: number, fetch?: Function }} options
   *   `mode` is required: live and sandbox use the same keys, so nothing else
   *   would stop a test from creating live payments.
   */
  constructor(secretKey, options) {
    const opts = options || {};
    // A real browser has a document and is not Node. A server test that
    // simulates a DOM (jsdom) is still Node and is let through.
    const onNode = typeof process !== 'undefined' && !!(process.versions && process.versions.node);
    if (typeof window !== 'undefined' && typeof window.document !== 'undefined' && !onNode) {
      throw new SecurePayAPIError('securepayapi runs on the server only: the secret key must never reach a browser.', { code: 'browser_not_allowed' });
    }
    // A key read from a file or an .env line often carries a line break or a
    // byte-order mark. Trim the ends; anything else that is not a plain
    // printable character is refused here, WITHOUT echoing the value: left in,
    // it makes an invalid header whose error text would contain the key.
    const key = typeof secretKey === 'string' ? secretKey.replace(/^﻿/, '').trim() : '';
    if (!key) {
      throw new SecurePayAPIError('A secret key (sp_secret_...) is required.', { code: 'missing_api_key' });
    }
    if (!/^[\x21-\x7E]+$/.test(key)) {
      throw new SecurePayAPIError('The secret key contains a space, a line break or a non-ASCII character. Pass the key alone.', { code: 'invalid_api_key_format' });
    }
    if (key.startsWith('sp_client_')) {
      throw new SecurePayAPIError('That is the publishable key (sp_client_...). The server needs the secret key (sp_secret_...).', { code: 'publishable_key_given' });
    }
    if (opts.mode !== 'live' && opts.mode !== 'sandbox') {
      throw new SecurePayAPIError("options.mode is required and must be 'live' or 'sandbox' (an unset configuration value must not silently mean live).", { code: 'mode_invalid' });
    }
    const doFetch = opts.fetch || globalThis.fetch;
    if (typeof doFetch !== 'function') {
      throw new SecurePayAPIError('No fetch available: use Node 18 or newer, or pass options.fetch.', { code: 'fetch_missing' });
    }
    const t = Number(opts.timeoutMs);
    // Fixed for the life of the client: what is created and what is confirmed
    // are compared against it, so it cannot be reassigned afterwards.
    Object.defineProperty(this, 'mode', { value: opts.mode, enumerable: true, writable: false, configurable: false });
    this.#key = key;
    this.#base = String(opts.baseUrl || BASE_URL).replace(/\/+$/, '');
    this.#timeout = Number.isFinite(t) && t > 0 ? Math.min(t, MAX_TIMER_MS) : 30000;
    this.#fetch = doFetch;

    this.paymentIntents = {
      /**
       * Create a payment intent in the client's mode. A `mode` in the params
       * may repeat it; another one is refused, so that nothing passed along
       * with an order can turn a sandbox client live, or a live one sandbox.
       * There is NO idempotency key: every call creates a new intent, so this
       * method never retries; after a timeout, check your own order first.
       */
      create: (params) => {
        if (!params || typeof params !== 'object') {
          throw new SecurePayAPIError('paymentIntents.create needs { amount, currency }.', { code: 'invalid_request' });
        }
        // A `mode` left undefined or null must not fall through to the API's
        // default (live): the client's own mode is always the one sent.
        if (params.mode !== undefined && params.mode !== null && params.mode !== this.mode) {
          throw new SecurePayAPIError(`This client is in ${this.mode} mode and cannot create an intent in another mode. Create a second client for it.`, { code: 'mode_mismatch' });
        }
        return this.#request('POST', '/api/v1/payment-intents', { ...params, mode: this.mode });
      },
      /** Read an intent back. Pass the id YOUR server stored, never one from the browser. */
      retrieve: (id) => this.#request('GET', '/api/v1/payment-intents/' + encodeURIComponent(requireId(id))),
      /** Set or clear (null) your own reference on an unpaid intent. Up to 128 characters. */
      setExternalId: (id, externalid) =>
        this.#request('POST', '/api/v1/payment-intents/' + encodeURIComponent(requireId(id)), { externalid }),
    };
  }

  /**
   * What to do with an order, from the intent your server read back:
   *  - 'paid'       succeeded, and amount, currency and mode match the order: fulfil once.
   *  - 'processing' the charge was sent and is not final: wait and read again; never charge again.
   *                 Once an order has read 'processing', a later 'unpaid' does not settle it
   *                 (a newer attempt can be declined while the first is unresolved): keep it held.
   *  - 'mismatch'   succeeded, but the amount, currency or mode is not the order's: MONEY MOVED.
   *                 Do not fulfil automatically and do not ask the customer to pay again;
   *                 hold the order for a person.
   *  - 'unpaid'     nothing was charged (requires_payment, failed): the customer may pay.
   * @param {object} intent  the result of paymentIntents.retrieve
   * @param {{ amount: number, currency?: string }} expected  from YOUR order
   * @returns {'paid'|'processing'|'mismatch'|'unpaid'}
   */
  paymentState(intent, expected) {
    if (!expected || !Number.isInteger(expected.amount)) {
      throw new SecurePayAPIError('The expected { amount } in minor units, from your own order, is required.', { code: 'invalid_request' });
    }
    if (!intent || typeof intent !== 'object') {
      throw new SecurePayAPIError('paymentState needs the intent read back with paymentIntents.retrieve.', { code: 'invalid_request' });
    }
    if (intent.status === 'succeeded') {
      const matches = intent.amount === expected.amount
        && intent.currency === String(expected.currency || 'USD').toUpperCase()
        && intent.mode === this.mode;
      return matches ? 'paid' : 'mismatch';
    }
    // Only the two statuses that say "nothing was taken" allow another payment.
    // Anything else, a status this version does not know included, is treated
    // as not final: waiting is safe, charging again is not.
    if (intent.status === 'requires_payment' || intent.status === 'failed') return 'unpaid';
    return 'processing';
  }

  /** True only when paymentState is 'paid'. A false is NOT "unpaid": see paymentState. */
  isPaid(intent, expected) {
    if (!expected || !Number.isInteger(expected.amount)) {
      throw new SecurePayAPIError('The expected { amount } in minor units, from your own order, is required.', { code: 'invalid_request' });
    }
    if (!intent || typeof intent !== 'object') return false;
    return this.paymentState(intent, expected) === 'paid';
  }

  toJSON() {
    return { mode: this.mode };
  }

  async #request(method, path, body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#timeout);
    let res;
    let text;
    try {
      res = await this.#fetch(this.#base + path, {
        method,
        headers: {
          Authorization: 'Bearer ' + this.#key,
          'User-Agent': 'securepayapi-node/' + VERSION,
          ...(body !== undefined && { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        // The API never redirects; following one would carry the key along.
        redirect: 'manual',
        signal: controller.signal,
      });
      text = await res.text();
    } catch (cause) {
      const timedOut = controller.signal.aborted;
      // The cause's own text is not repeated: it can quote request headers.
      throw new SecurePayAPIError(
        timedOut
          ? 'The request to securepayAPI timed out; whether it was carried out is unknown.'
          : 'No answer from securepayAPI (not reached, or the connection broke); whether the request was carried out is unknown.',
        { type: 'network', code: timedOut ? 'timeout' : 'network_error' },
      );
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = null;
    }
    if (!res.ok) {
      const e = (data && data.error) || {};
      throw new SecurePayAPIError(e.message || 'securepayAPI answered HTTP ' + res.status + '.', {
        status: res.status, type: e.type || 'api', code: e.code || 'http_' + res.status, raw: data,
      });
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new SecurePayAPIError('securepayAPI answered without a JSON object.', { status: res.status, type: 'api', code: 'invalid_response' });
    }
    return data;
  }
}

function requireId(id) {
  if (typeof id !== 'string' || !id) {
    throw new SecurePayAPIError('A payment intent id is required.', { code: 'invalid_request' });
  }
  return id;
}

/**
 * Read the body securepayAPI posts to your notify_url: { id, status, externalid }.
 * It is NOT signed, so this is only a hint: find your order by `externalid`,
 * take the intent id you stored on it, call paymentIntents.retrieve and paymentState.
 * Returns null when the body is not such a message.
 * @param {unknown} body  the parsed JSON body, or the raw string
 */
function parseNotification(body) {
  let b = body;
  // A raw body parser hands over bytes (a Buffer), not a string.
  if (b instanceof Uint8Array) b = Buffer.from(b).toString('utf8');
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch (_) {
      return null;
    }
  }
  if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !b.id) return null;
  if (b.status !== 'succeeded' && b.status !== 'processing') return null;
  return { id: b.id, status: b.status, externalid: typeof b.externalid === 'string' ? b.externalid : null };
}

module.exports = { SecurePayAPI, SecurePayAPIError, parseNotification, VERSION };
module.exports.default = SecurePayAPI;

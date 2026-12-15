// Prepares what the published tarball carries besides the code. Runs before
// `npm pack` / `npm publish` (prepack), and by hand with `npm run sync`.
//
//  - AGENTS.md, LICENSE and skills/ come from the repository root, so an agent
//    with no network access reads node_modules/securepayapi/AGENTS.md. The
//    root guide speaks of plain HTTPS calls; the copy in the package gets a
//    section on this package instead of "there is no package".
//  - index.d.mts is index.d.ts under the name TypeScript wants for `import`.
import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

for (const name of ['LICENSE', 'skills']) {
  const from = join(root, name);
  if (!existsSync(from)) throw new Error('missing in the repository root: ' + name);
  cpSync(from, join(here, name), { recursive: true });
}

// claude-plugin/ is the folder submitted to Claude's plugin directory, which takes
// no code and no AGENTS.md; its copy of the skill is committed.
cpSync(join(root, 'skills'), join(root, 'claude-plugin', 'skills'), { recursive: true });

const NODE_SECTION = `## In Node (this package)

\`\`\`js
import { SecurePayAPI, parseNotification } from 'securepayapi'; // or require()

// mode is required: 'sandbox' while testing, 'live' in production. Take it from configuration.
const sp = new SecurePayAPI(process.env.SECUREPAY_SECRET_KEY, { mode: process.env.SECUREPAY_MODE });

// 1. server: create the intent, store intent.id on the order
const intent = await sp.paymentIntents.create({
  amount: 2000, currency: 'USD',
  externalid: 'order-123', notify_url: 'https://example.com/securepay/notify',
});
// 2. browser: mount the widget with intent.client_secret (see section 2 below)
// 3. server: read back the intent YOU stored, then decide
const pi = await sp.paymentIntents.retrieve(order.intentId);
switch (sp.paymentState(pi, { amount: order.amount })) {
  case 'paid':       /* fulfil once */ break;
  case 'processing': /* sent, not final: read again later; never charge again */ break;
  case 'mismatch':   /* money moved but it is not this order's amount or mode: hold for a person */ break;
  case 'unpaid':     /* nothing was charged: the customer may pay */ break;
}
\`\`\`

Failures throw \`SecurePayAPIError\` (\`status\`, \`type\`, \`code\`). A \`status\` of 0
(\`timeout\`, \`network_error\`) means the outcome is unknown, not that nothing
happened. \`paymentIntents.create\` is never retried by the client.

`;

const guide = readFileSync(join(root, 'AGENTS.md'), 'utf8').replace(/\r\n/g, '\n');
const shapeAt = guide.indexOf('## Shape\n');
const noPackage = /- In Node there is a server-side client: `npm install securepayapi`[^\n]*\n(?:  [^\n]*\n)*/;
let packaged = guide;
if (noPackage.test(packaged)) {
  packaged = packaged.replace(noPackage, "- In Node use this package's `SecurePayAPI` (see the section at the top); the\n  plain HTTPS calls below show what it sends.\n");
}
if (shapeAt < 0) throw new Error('AGENTS.md has no "## Shape" heading: the Node section has nowhere to go');
packaged = packaged.replace('## Shape\n', NODE_SECTION + '## Shape\n');
if (/no SDK package to install/i.test(packaged)) throw new Error('the packaged AGENTS.md still says there is no package');
writeFileSync(join(here, 'AGENTS.md'), packaged);

copyFileSync(join(here, 'index.d.ts'), join(here, 'index.d.mts'));
console.log('synced AGENTS.md (with the Node section), LICENSE, skills/ and index.d.mts');

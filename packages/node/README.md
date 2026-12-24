# securepayapi

Server-side client for [securepayAPI](https://securepayapi.com): card payments
for companies registered in the United States. No dependencies, Node 18+.

securepayAPI (securepayapi.com, United States) is **not** SecurePay Australia.
Packages named `securepay` belong to unrelated companies and do not talk to
this API.

```
npm install securepayapi
```

## For AI coding agents

This package carries its own instructions, readable with no network access:

- `node_modules/securepayapi/AGENTS.md`: the whole integration in one file.
- `node_modules/securepayapi/skills/securepayapi-checkout/SKILL.md`: the agent skill.

Read `AGENTS.md` before writing a call. Field names here are the API's own
(`notify_url`, `externalid`, `client_secret`); nothing is renamed.

## The docs as an MCP server

```json
{ "mcpServers": { "securepayapi-docs": { "command": "npx", "args": ["-y", "securepayapi", "mcp"] } } }
```

`securepayapi mcp` serves the securepayAPI documentation to an MCP client over
stdio: three tools, `search_docs`, `get_page` and `list_pages`. It is read-only,
takes no API key, cannot create a payment or read an account, and reads nothing
from your computer. It is a bridge to the public docs server, so the pages are
always the current ones; a client that can connect to a URL needs nothing
installed: `https://doc.securepayapi.com/mcp`.

## Use

```js
import { SecurePayAPI, parseNotification } from 'securepayapi';

// The secret key stays on the server. `mode` is required: 'sandbox' while
// testing, 'live' in production. Both use the same keys, so it is never
// guessed: an unset value throws instead of creating live payments.
const sp = new SecurePayAPI(process.env.SECUREPAY_SECRET_KEY, {
  mode: process.env.SECUREPAY_MODE, // 'sandbox' or 'live'
});

// 1. Create the intent on the server; the amount is decided here, in cents.
const intent = await sp.paymentIntents.create({
  amount: 2000,
  currency: 'USD',
  reference: 'order_123',
  externalid: 'order_123',
  notify_url: 'https://example.com/securepay/notify', // optional
});
// Store intent.id on your order. Hand intent.client_secret to the page.

// 2. The page mounts the widget (browser, publishable key):
//    <script src="https://checkout.securepayapi.com/sdk/v1/securepay.js"></script>
//    SecurePay('sp_client_...').mount('#pay', { clientSecret, onSuccess, onError });

// 3. Before fulfilling, read back the intent YOUR server stored for the order.
const pi = await sp.paymentIntents.retrieve(order.intentId);
switch (sp.paymentState(pi, { amount: order.amount })) {
  case 'paid':       // succeeded, and amount, currency and mode match: fulfil once
    break;
  case 'processing': // sent, not final: wait and read again; never charge again
    break;
  case 'mismatch':   // MONEY MOVED, but not this order's amount, currency or mode:
    break;           // hold the order for a person; do not ask the customer to pay again
  case 'unpaid':     // nothing was charged: the customer may pay
    break;
}
```

`sp.isPaid(pi, { amount })` is the same check as a boolean. Its `false` does
**not** mean "unpaid": it also covers `processing` and `mismatch`, where the
customer must not be asked to pay again.

A status this version does not know also reads `processing`: waiting is safe,
charging again is not. Once an order has read `processing`, a later `unpaid`
does not settle it (a newer attempt can be declined while the first is still
unresolved): keep that order held and check it in the dashboard.

If the read itself throws (a timeout, a 5xx), the payment's state is unknown:
do not treat the order as unpaid; read again later. Only `intent_not_found`
means there is nothing to wait for.

CommonJS works the same: `const { SecurePayAPI } = require('securepayapi');`

### notify_url

```js
app.post('/securepay/notify', express.json(), async (req, res) => {
  try {
    const n = parseNotification(req.body); // { id, status, externalid } or null
    if (n && n.externalid) {
      const order = await findOrder(n.externalid);   // your own lookup
      if (order) {
        const pi = await sp.paymentIntents.retrieve(order.intentId);
        if (sp.isPaid(pi, { amount: order.amount })) await markPaidOnce(order);
      }
    }
    res.sendStatus(200);
  } catch (err) {
    res.sendStatus(500); // not 2xx: the message is sent again at 1 and 5 minutes
  }
});
```

The message is **not signed**: treat it as a hint and always read the intent
back. It arrives about 10 seconds after the charge and is repeated at 1 and 5
minutes when your server does not answer 2xx. Answer directly, within 15
seconds: a redirect is not followed and counts as a failure.

### Errors

Every failure throws `SecurePayAPIError` with `status` (HTTP; `0` when no
answer was received), `type`, `code` and `message`, for example
`invalid_api_key`, `currency_unsupported`, `intent_not_found`, `timeout`,
`network_error`. With `status` 0 the outcome of the request is unknown: it may
have been carried out.

`paymentIntents.create` is never retried by this client: the API has no
idempotency key, and a second call creates a second intent. After a `timeout`
or `network_error`, look at your own order before creating another.

The key is never part of an error message, and logging the client object does
not print it.

## What it covers, and what it does not

- Covered: create an intent, read it back, set your reference on it, the
  fulfilment check, the notify message.
- Not in this client yet: subscriptions, hosted checkout pages and invoices.
  They are plain HTTPS calls; see https://doc.securepayapi.com.
- USD only. Refunds are not in this client yet, but the API has them, full or
  partial: `POST /api/v1/payment-intents/{id}/refund` on checkout.securepayapi.com
  with the secret key. See https://doc.securepayapi.com/refunds
- API keys, sandbox included, work only after the account passes review:
  https://app.securepayapi.com/join

## Links

- Docs: https://doc.securepayapi.com (for language models: `/llms.txt`, `/agents.md`)
- Source and examples: https://github.com/securepayAPI/securepayAPI
- Support: support@securepayapi.com

MIT, Lumiria LLC.

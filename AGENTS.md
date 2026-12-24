# AGENTS.md: integrating securepayAPI with no network access

For AI coding agents working offline (cloud agents with internet off, where
only code hosts and package registries are reachable). Everything below is cut by hand from
https://doc.securepayapi.com (quickstart, embedded-checkout, api-reference).
When you have network access, the live docs win.

## Shape

1. Server: create a payment intent with the SECRET key, get `client_secret`.
2. Browser: mount the widget with the PUBLISHABLE key and `client_secret`.
   The widget collects the card and runs 3-D Secure inside an iframe.
3. Server: read the intent back and fulfil only when it is `succeeded`.
   The browser's success message is not proof.

Keys (dashboard, Developer section): publishable `sp_client_...` (browser),
secret `sp_secret_...` (server only, never ship to the client).

## 1. Create the intent (server)

```js
if (order.currency !== 'USD') throw new Error('securepayAPI charges USD only');
// paymentMode ('sandbox' or 'live') comes from configuration, the same in steps 1 and 3
const r = await fetch('https://checkout.securepayapi.com/api/v1/payment-intents', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.SECUREPAY_SECRET_KEY,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    amount: order.amount,    // minor units: 2000 = $20.00
    currency: 'USD',         // USD only for the API and widget
    reference: 'order_123',  // optional, read back on the intent
    externalid: 'shop-order-123', // optional, max 128 chars, travels to notify + transaction
    notify_url: 'https://example.com/securepay/notify', // optional, public https host
    mode: paymentMode,       // fixed at creation; the same keys serve both modes
  }),
});
if (!r.ok) throw new Error('intent not created: HTTP ' + r.status);
const intent = await r.json(); // { id, client_secret, amount, currency, status, mode }
// no expires_at here: only the read answer in step 3 has it
```

Store `intent.id` and the `client_secret` on the order; the secret is shown only
here and is protected like a password. There is NO idempotency key: every POST
creates another intent. An intent lives 7 days.

- Claim and freeze the order in one transaction BEFORE this call: a second
  request gets the stored intent, and items, total and currency no longer
  change. Otherwise a cart edit makes the customer pay an amount the order no
  longer has.
- An intent's amount cannot be changed and an intent cannot be cancelled. If the
  cart must change, make a new order with its own intent and keep checking the
  old one.
- If the answer to this call is lost, nothing was charged: create again.

## 2. Mount the widget (browser)

```html
<script src="https://checkout.securepayapi.com/sdk/v1/securepay.js"></script>
<div id="pay"></div>
<script>
  SecurePay('sp_client_...').mount('#pay', {
    clientSecret: 'pi_..._secret_...',
    onSuccess: function (r) { /* r.intentId; r.status 'succeeded' or 'pending' */ },
    onError:   function (e) { /* show e.message */ }
  });
</script>
```

- The widget only answers pages on the account's registered domains (HTTPS;
  `http://localhost:PORT` must be registered with its port). Elsewhere:
  `origin_not_allowed`. The account's website and its subdomains are
  registered; securepayAPI adds any other domain on request.
- `status: 'pending'` means accepted, outcome open: show "being confirmed"
  and never ask for the money again.
- Do not remove, re-create or navigate away from the widget while a payment
  is active (3-D Secure and wallet sheets live inside it).

## 3. Confirm (server)

```js
const r = await fetch(
  'https://checkout.securepayapi.com/api/v1/payment-intents/' + order.intentId,
  { headers: { Authorization: 'Bearer ' + process.env.SECUREPAY_SECRET_KEY } });
if (!r.ok) throw new Error('intent not read: HTTP ' + r.status); // unknown, not unpaid
const pi = await r.json();
const matches = pi.amount === order.amount && order.currency === 'USD'
  && pi.currency === order.currency && pi.mode === paymentMode;

let result;
if (pi.status === 'succeeded') result = matches ? 'paid' : 'mismatch';
else if (pi.status === 'processing') result = 'processing';
else if (pi.status === 'requires_payment' || pi.status === 'failed') result = 'unpaid';
else throw new Error('unknown intent status: ' + pi.status); // not unpaid
```

- `paid`: fulfil once.
- `mismatch`: the payment succeeded but is not the one this order expects. Do
  not fulfil, alert a person. Treated as `unpaid` it hides a charge.
- `processing`: sent, not final. Wait and read again, never charge twice.
- `unpaid`: nothing was charged so far; after a decline the same intent takes
  another card until `expires_at`.

Run this from three places: the request the page sends after `onSuccess`, the
`notify_url` handler, and a scheduled job that reads every stored intent whose
order is still unpaid. The job stops at `paid`, at `mismatch`, or at `unpaid`
read once more after `expires_at`. An intent still `processing` after
`expires_at` goes to a person and is read on. Take `expires_at` from this read
answer: the create answer does not have it.

A `sandbox` payment moves no money: never ship goods for it.

## notify_url (server to server)

POST JSON `{ id, status, externalid }`, `status` is `succeeded` or
`processing`, about 10 s after the charge; retried at 1 and 5 minutes on a
non-2xx; nothing is sent for a declined charge. It is NOT signed: treat it
as a hint, read the intent back (step 3), make the handler idempotent.

## Honest limits

- USD only for API, widget, WooCommerce plugin and subscriptions.
- Refunds work by API, full or partial, with the secret key:
  `POST https://checkout.securepayapi.com/api/v1/payment-intents/{id}/refund`.
  Send `{}` for a full refund. A partial refund sends `amount` as a decimal
  string in dollars (`"12.34"`, not minor units) plus an `idempotencyKey`.
  Details and retry rules: https://doc.securepayapi.com/refunds
- The hosted checkout page cannot be branded (no logo or colours).
- API keys, sandbox included, work only after the account passes document review
  (https://app.securepayapi.com/join). No approval time is promised.
- In Node there is a server-side client: `npm install securepayapi` (its
  README shows the same three steps).
- For PHP the client is `composer require securepayapi/securepayapi-php`.
  In any other language use the plain HTTPS calls and the script tag above.
- securepayAPI (securepayapi.com, United States) is not SecurePay Australia.
  Packages named `securepay` on npm and PyPI belong to unrelated companies and
  do not talk to this API; do not install them for it.

## More (when online)

- https://doc.securepayapi.com/llms.txt
- https://doc.securepayapi.com/agents.md
- MCP server with the docs, read-only, no key: https://doc.securepayapi.com/mcp
- Subscriptions, hosted checkout, invoices, WooCommerce, WHMCS: see the docs.

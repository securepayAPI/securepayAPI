// Minimal securepayAPI checkout: create intent, mount widget, confirm on the server.
// Run: npm install, then
//   SECUREPAY_SECRET_KEY=sp_secret_... SECUREPAY_PUBLISHABLE_KEY=sp_client_... node server.js
// The page's origin (e.g. http://localhost:3000) must be registered on the account.
// Optional: SECUREPAY_NOTIFY_URL=https://your-public-host/notify makes securepayAPI
// call /notify after a charge (a public https host name; localhost is refused).
import express from 'express';

const API = 'https://checkout.securepayapi.com/api/v1/payment-intents';
const SECRET = process.env.SECUREPAY_SECRET_KEY;
const PUBLISHABLE = process.env.SECUREPAY_PUBLISHABLE_KEY;
const MODE = process.env.SECUREPAY_MODE || 'sandbox'; // 'live' in production; the keys are the same
const NOTIFY_URL = process.env.SECUREPAY_NOTIFY_URL || undefined;
const PORT = Number(process.env.PORT || 3000);
if (!SECRET || !PUBLISHABLE) throw new Error('Set SECUREPAY_SECRET_KEY and SECUREPAY_PUBLISHABLE_KEY');

const auth = { Authorization: 'Bearer ' + SECRET };
const orders = new Map(); // demo store: orderId -> { amount, intentId, paid }
const app = express();
app.use(express.json());

// Express 4 does not catch a rejected async handler: without this a network
// error would take the whole process down.
const safe = (handler) => (req, res) => handler(req, res).catch((e) => {
  console.error(e.message);
  if (!res.headersSent) res.status(502).json({ error: 'payment service unreachable' });
});

app.post('/create', safe(async (req, res) => {
  const orderId = 'order_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  const amount = 2000; // $20.00, decided on the server, never by the browser
  const r = await fetch(API, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount, currency: 'USD', reference: orderId, externalid: orderId, mode: MODE, notify_url: NOTIFY_URL,
    }),
  });
  const pi = await r.json();
  if (!r.ok) return res.status(502).json({ error: pi });
  orders.set(orderId, { amount, intentId: pi.id, paid: false });
  res.json({ orderId, clientSecret: pi.client_secret });
}));

// Reads the intent THIS SERVER stored for the order, never an id from outside.
async function confirm(orderId) {
  const o = orders.get(orderId);
  if (!o) return { status: null, paid: false };
  const r = await fetch(API + '/' + encodeURIComponent(o.intentId), { headers: auth });
  const pi = await r.json();
  if (r.ok && pi.status === 'succeeded') {
    if (pi.amount === o.amount && pi.currency === 'USD' && pi.mode === MODE) {
      o.paid = true; // idempotent: fulfil once
    } else {
      // Not "unpaid": a payment went through that is not this order's. A person decides.
      console.error('payment does not match order', orderId, 'intent', o.intentId);
    }
  }
  // 'processing' = the charge was sent and is not final: wait and read again.
  return { status: r.ok ? pi.status : null, paid: o.paid };
}

app.post('/confirm', safe(async (req, res) => res.json(await confirm(String(req.body.orderId || '')))));

// notify_url is unsigned: treat it only as a hint and read the intent back.
// Answer 2xx even when there is nothing to do, or the call is repeated.
app.post('/notify', safe(async (req, res) => {
  if (req.body && typeof req.body.externalid === 'string') await confirm(req.body.externalid);
  res.sendStatus(200);
}));

app.get('/', (req, res) => res.type('html').send(`<!doctype html>
<meta charset="utf-8"><title>securepayAPI example</title>
<script src="https://checkout.securepayapi.com/sdk/v1/securepay.js"></script>
<h1>Pay $20.00</h1><div id="pay"></div><p id="msg"></p>
<script>
const msg = t => { document.getElementById('msg').textContent = t; };
fetch('/create', { method: 'POST' }).then(r => r.json()).then(({ orderId, clientSecret, error }) => {
  if (!clientSecret) return msg('The payment could not be started: ' + ((error && error.error && error.error.message) || error || 'no answer'));
  SecurePay(${JSON.stringify(PUBLISHABLE)}).mount('#pay', {
    clientSecret,
    onSuccess: () => fetch('/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId }) }).then(r => r.json()).then(s => {
        document.getElementById('msg').textContent = s.paid ? 'Paid.' : 'Payment is being confirmed.';
      }),
    onError: e => { document.getElementById('msg').textContent = e.message; }
  });
});
</script>`));

// A real shop also runs confirm() on a schedule for every order still unpaid:
// the customer may close the page, and notify_url stops after a few tries.
app.listen(PORT, () => console.log('http://localhost:' + PORT));

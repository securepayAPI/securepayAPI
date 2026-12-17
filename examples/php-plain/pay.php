<?php
// Minimal securepayAPI checkout in plain PHP (7.4+, curl extension).
//
// Environment: SECUREPAY_SECRET_KEY, SECUREPAY_PUBLISHABLE_KEY,
//   SECUREPAY_MODE (sandbox by default; live in production, with the same keys),
//   SECUREPAY_NOTIFY_URL (optional: https://your-public-host/pay.php?notify=1).
// The page's origin must be registered on the account: its website and subdomains
// are; securepayAPI adds any other domain on request.
//
// GET  pay.php          -> creates an intent and shows the widget
// GET  pay.php?check=1  -> server-side confirmation of the intent this session created
// POST pay.php?notify=1 -> notify_url handler (unsigned: only a hint)
//
// The intent id is kept on the server (here: the session; in a real shop: the
// order row) and never taken from the browser: a page could otherwise hand
// back the id of somebody else's paid intent.

const API = 'https://checkout.securepayapi.com/api/v1/payment-intents';
$secret = (string) getenv('SECUREPAY_SECRET_KEY');
$publishable = (string) getenv('SECUREPAY_PUBLISHABLE_KEY');
$mode = getenv('SECUREPAY_MODE') ?: 'sandbox';
$notifyUrl = getenv('SECUREPAY_NOTIFY_URL') ?: null;
$amount = 2000; // $20.00, decided on the server

if ($secret === '' || $publishable === '') {
    http_response_code(500);
    exit('Set SECUREPAY_SECRET_KEY and SECUREPAY_PUBLISHABLE_KEY.');
}

// Returns [httpStatus, decodedBody]; httpStatus 0 = the service was not reached.
function sp_call(string $url, string $secret, ?array $body = null): array {
    $ch = curl_init($url);
    $headers = ['Authorization: Bearer ' . $secret];
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
        curl_setopt($ch, CURLOPT_POST, true);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    curl_setopt_array($ch, [
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 30,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    $data = is_string($raw) ? json_decode($raw, true) : null;
    return [$status, is_array($data) ? $data : []];
}

function sp_is_paid(int $status, array $pi, int $amount, string $mode): bool {
    return $status === 200 && ($pi['status'] ?? '') === 'succeeded' && ($pi['amount'] ?? 0) === $amount
        && ($pi['currency'] ?? '') === 'USD' && ($pi['mode'] ?? '') === $mode;
}

if (isset($_GET['notify'])) {
    // The body is { id, status, externalid } and is NOT signed. A real shop finds
    // its own order by `externalid`, takes the intent id it stored on that order,
    // reads that intent back as below and marks the order paid once. This demo
    // has no order table, so it only answers; the session check does the work.
    http_response_code(200);
    exit;
}

session_start();

if (isset($_GET['check'])) {
    $intentId = $_SESSION['sp_intent_id'] ?? '';
    [$status, $pi] = $intentId !== '' ? sp_call(API . '/' . rawurlencode($intentId), $secret) : [0, []];
    header('Content-Type: application/json');
    // 'processing' = the charge was sent and is not final: wait and read again.
    echo json_encode(['status' => $pi['status'] ?? null, 'paid' => sp_is_paid($status, $pi, $amount, $mode)]);
    exit;
}

// A reload must not hide a payment already made: read the session's intent first.
if (!empty($_SESSION['sp_intent_id'])) {
    [$status, $old] = sp_call(API . '/' . rawurlencode($_SESSION['sp_intent_id']), $secret);
    if (sp_is_paid($status, $old, $amount, $mode)) {
        exit('Paid.');
    }
    if ($status === 200 && ($old['status'] ?? '') === 'processing') {
        exit('Payment is being confirmed. Reload this page in a minute.');
    }
}

$orderId = 'order_' . bin2hex(random_bytes(6));
$request = ['amount' => $amount, 'currency' => 'USD', 'reference' => $orderId, 'externalid' => $orderId, 'mode' => $mode];
if ($notifyUrl !== null) {
    $request['notify_url'] = $notifyUrl;
}
[$status, $pi] = sp_call(API, $secret, $request);
if ($status !== 200 || empty($pi['id']) || empty($pi['client_secret'])) {
    http_response_code(502);
    exit('The payment could not be started: ' . htmlspecialchars($pi['error']['message'] ?? 'the payment service did not answer'));
}
$_SESSION['sp_intent_id'] = $pi['id'];
?><!doctype html>
<meta charset="utf-8"><title>securepayAPI PHP example</title>
<script src="https://checkout.securepayapi.com/sdk/v1/securepay.js"></script>
<h1>Pay $20.00</h1><div id="pay"></div><p id="msg"></p>
<script>
SecurePay(<?= json_encode($publishable) ?>).mount('#pay', {
  clientSecret: <?= json_encode($pi['client_secret']) ?>,
  onSuccess: function () {
    fetch('?check=1')
      .then(function (r) { return r.json(); })
      .then(function (s) { document.getElementById('msg').textContent = s.paid ? 'Paid.' : 'Payment is being confirmed.'; });
  },
  onError: function (e) { document.getElementById('msg').textContent = e.message || 'The payment did not go through.'; }
});
</script>

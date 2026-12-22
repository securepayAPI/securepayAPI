/** `live` moves money; `sandbox` moves none. Fixed when the intent is created. */
export type Mode = 'live' | 'sandbox';

/**
 * `processing` = the charge was sent and is not final: neither paid nor unpaid.
 * There is no "expired" status: an intent past `expires_at` keeps its status.
 */
export type PaymentIntentStatus = 'requires_payment' | 'processing' | 'succeeded' | 'failed';

export interface CreatePaymentIntentParams {
  /** Minor units: 2000 = $20.00. Decided by your server, never by the browser. */
  amount: number;
  /** Only "USD". */
  currency: 'USD';
  /** Your order id, read back on the intent. Up to 200 characters. */
  reference?: string;
  /** Your identifier on the transaction; comes back in the notify message. Keep it to 128 characters. */
  externalid?: string;
  /** Public https address of your server, called after a charge (unsigned). */
  notify_url?: string;
  /** Flat object of strings, up to 4 KB serialised. */
  metadata?: Record<string, string>;
  /** 5 to 100 characters. */
  description?: string;
  /** 5 to 100 characters. */
  descriptor?: string;
  theme?: 'light' | 'dark';
  /** May only repeat the client's mode; another one is refused (`mode_mismatch`). */
  mode?: Mode;
  /** Recurring agreement set-up; see the docs (recurring-payments). */
  subscription?: Record<string, unknown>;
}

export interface CreatedPaymentIntent {
  id: string;
  /** Hand this to the page that mounts the widget. Never log it. */
  client_secret: string;
  amount: number;
  currency: string;
  status: PaymentIntentStatus;
  mode: Mode;
  subscription?: Record<string, unknown>;
}

export interface PaymentIntent {
  id: string;
  status: PaymentIntentStatus;
  amount: number;
  currency: string;
  mode: Mode;
  reference: string | null;
  externalid: string | null;
  /** Always an object; `{}` when none was given. */
  metadata: Record<string, string>;
  /** The transaction reference on the processing side, once an attempt was made. */
  transaction_reference: string | null;
  last_attempt: { reference: string; outcome: string; message: string | null; at: string } | null;
  created_at: string;
  expires_at: string;
  /** Set only when the payment succeeded. */
  paid_at: string | null;
  subscription?: Record<string, unknown>;
}

export interface SecurePayAPIOptions {
  /** Required. Live and sandbox use the same keys, so it is never guessed. Sent on create, checked by paymentState. */
  mode: Mode;
  baseUrl?: string;
  /** Default 30000. */
  timeoutMs?: number;
  /** A fetch implementation; default: the global one (Node 18+). */
  fetch?: (input: string, init?: any) => Promise<any>;
}

/**
 * - `paid`: succeeded and matching your order: fulfil once.
 * - `processing`: sent, not final (or a status this version does not know): wait and read again;
 *   never charge again. Once an order has read `processing`, a later `unpaid` does not settle it.
 * - `mismatch`: succeeded but the amount, currency or mode is not your order's. Money moved:
 *   do not fulfil automatically, do not ask the customer to pay again, hold it for a person.
 * - `unpaid`: nothing was charged: the customer may pay.
 */
export type PaymentState = 'paid' | 'processing' | 'mismatch' | 'unpaid';

export class SecurePayAPIError extends Error {
  /** HTTP status; 0 when no answer was received (the outcome of the request is then unknown). */
  status: number;
  /** From the API: `authentication`, `invalid_request`, `not_found`, `forbidden`, `conflict`, `server`. From this client: `network`, `client`, `api`. */
  type: string;
  /** For example `invalid_api_key`, `currency_unsupported`, `intent_not_found`, `timeout`, `network_error`. */
  code: string;
  /** The API's decoded error body, when there was one. Never contains the key. */
  raw: unknown;
}

export class SecurePayAPI {
  /** @param secretKey `sp_secret_...`; server only. */
  constructor(secretKey: string, options: SecurePayAPIOptions);
  readonly mode: Mode;
  paymentIntents: {
    /** No idempotency key exists: every call creates a new intent; never retried here. */
    create(params: CreatePaymentIntentParams): Promise<CreatedPaymentIntent>;
    /** Pass the id your server stored for the order, never one from the browser. */
    retrieve(id: string): Promise<PaymentIntent>;
    /** Only while the intent is unpaid. `null` clears it. */
    setExternalId(id: string, externalid: string | null): Promise<{ id: string; externalid: string | null }>;
  };
  /** The decision for an order; `expected` comes from your own order (currency defaults to USD). */
  paymentState(intent: PaymentIntent, expected: { amount: number; currency?: string }): PaymentState;
  /** `paymentState(...) === 'paid'`. A `false` is NOT "unpaid": it can be `processing` or `mismatch`. */
  isPaid(intent: PaymentIntent | null | undefined, expected: { amount: number; currency?: string }): boolean;
}

/** The unsigned body posted to notify_url. A hint only: read the intent back before fulfilling. */
export function parseNotification(body: unknown): { id: string; status: 'succeeded' | 'processing'; externalid: string | null } | null;

export const VERSION: string;
export default SecurePayAPI;

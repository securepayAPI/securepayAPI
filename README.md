# securepayAPI: card payments for US companies, built to be integrated by AI agents

securepayAPI is a card payment service for businesses registered in the
United States (LLC or corporation; the founder can be of any nationality and
live anywhere). It works the way an agent already knows from Stripe's Payment
Intents: the server creates an intent, the browser pays it through an embedded
widget with a client secret, the server reads the result back. The calls and
field names are our own; they are all in `AGENTS.md`.

- Docs: https://doc.securepayapi.com (machine-readable: `/llms.txt`, `/agents.md`)
- Sign up: https://app.securepayapi.com/join (every account passes document review by a person)
- Agent skill: `skills/securepayapi-checkout/SKILL.md` (also served at
  https://doc.securepayapi.com/.well-known/agent-skills/index.json)

## Install into your agent

| Tool | How |
|---|---|
| Claude Code | `/plugin marketplace add securepayapi/securepayapi` then `/plugin install securepayapi@securepayapi` |
| Gemini CLI | `gemini extensions install https://github.com/securepayapi/securepayapi` |
| Codex | `codex plugin marketplace add securepayapi/securepayapi`, then install securepayAPI from the plugins list |
| Cursor, any other agent | the repo root has `AGENTS.md`; copy it, or point the agent at https://doc.securepayapi.com/agents.md |
| Cloud agents without internet | this repository is readable where only code hosts are allowed: `AGENTS.md` at the root is the whole integration, with no link that must be followed |

## Docs over MCP

The documentation is also a public MCP server (Streamable HTTP), listed in the
official MCP Registry as `com.securepayapi/docs`:

```
https://doc.securepayapi.com/mcp
```

It is read-only and needs no account or API key. Three tools: `search_docs`,
`get_page`, `list_pages`. It cannot create payments or read an account. The
plugins and the extension above connect it for you; to add only the server:

```
claude mcp add --transport http securepayapi-docs https://doc.securepayapi.com/mcp
```

For a client that starts a command instead of connecting to a URL, the npm
package carries the same server over stdio:

```json
{ "mcpServers": { "securepayapi-docs": { "command": "npx", "args": ["-y", "securepayapi", "mcp"] } } }
```

Cursor and VS Code settings: https://doc.securepayapi.com/for-ai-agents

## The integration in three steps

1. Server creates a payment intent with the secret key (`sp_secret_...`), amount in cents, USD.
2. Browser mounts the widget with the publishable key (`sp_client_...`) and the intent's `client_secret`. Card entry and 3-D Secure run inside the widget.
3. Server reads the intent back and fulfils only on `succeeded`.

For Node and PHP there is a server-side client that carries this guide and the
skill inside it:

```
npm install securepayapi
composer require securepayapi/securepayapi-php
```

Sources: `packages/node/` here, and
https://github.com/securepayAPI/securepayapi-php for PHP (7.4 or newer).

Working examples (plain HTTPS calls, no client package):

- `examples/node-express/`: Node 18+, no dependencies besides Express.
- `examples/php-plain/`: plain PHP, no framework, for any shared host.

More ways to take payments, see the docs: hosted payment links, invoices,
subscriptions (plans, renewals with retries), the WooCommerce plugin, the
WHMCS module, Apple Pay and Google Pay in the widget.

## Typical integrations

These are examples of what developers build with it, not a list of approved
business types (that is decided per application in review):
hosting and VPS billing on WHMCS, WooCommerce stores, membership and
subscription sites, booking and ticketing pages, SaaS checkouts, invoice
links for agencies and consultants.

## Moving from another processor

A business whose account was closed by Stripe, Shopify Payments or PayPal may
apply. It must be registered in the United States, a person reviews every
application, and approval is not guaranteed.

- What a closure notice means and what happens to held funds:
  https://doc.securepayapi.com/payment-account-closed
- What changes in the code: https://doc.securepayapi.com/switch-processor

## Honest limits

- API, widget, WooCommerce plugin and subscriptions charge in USD.
- Refunds, full or partial, are made from the server with the secret key: `POST /api/v1/payment-intents/{id}/refund` (https://doc.securepayapi.com/refunds).
- The hosted payment page cannot be branded (no logo or colours).
- API keys, sandbox included, work only after the account passes review; no time
  is promised here.
- Client packages exist for Node and PHP only; in any other language the
  integration is plain HTTPS calls and one script tag, as in the examples.
- securepayAPI (securepayapi.com, United States) is not SecurePay Australia.
  Packages named `securepay` on npm and PyPI belong to unrelated companies and
  do not talk to this API; do not install them for it.

## Support

Chat in the dashboard (https://app.securepayapi.com); support@securepayapi.com.
Operated by Lumiria LLC.

License: MIT (examples and docs in this repository).

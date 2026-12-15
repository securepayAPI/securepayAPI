# securepayAPI for Claude

Helps Claude integrate and debug [securepayAPI](https://securepayapi.com) card
payments: Payment Intents, the embedded checkout widget, hosted checkout,
subscriptions and webhooks. securepayAPI is a United States service operated by
Lumiria LLC; it is not SecurePay Australia.

## What is inside

- **A skill**, `securepayapi-checkout`: the payment flow, the rules that decide
  money, and which page of the documentation to read for each task.
- **A connection to the public documentation** over MCP,
  `https://doc.securepayapi.com/mcp`. It needs no key and is read-only: it
  searches and returns documentation pages.

The plugin contains no scripts and no hooks. It does not create payments, move
money or access any account.

## What it sends

Claude sends the documentation server a search query or the path of a page.
Privacy policy: https://app.securepayapi.com/legal/privacy

## Try it

- "Add a securepayAPI card payment to my checkout page."
- "Which status means a securepayAPI payment can be fulfilled?"
- "How do I test 3-D Secure in the securepayAPI sandbox?"

## Links

- Documentation: https://doc.securepayapi.com
- Examples and client packages: https://github.com/securepayAPI/securepayAPI
- Support: support@securepayapi.com

# Name.com sandbox setup

## Account
- Reseller dashboard: name.com/account/reseller
- Signup answers: reseller = Yes; integration = "Build a domain registrar business or storefront"; timeline = within 30 days; volume = lowest option.

## Tokens
- Created at: name.com/account/settings/api
- Two kinds:
  - **Test** (sandbox, `https://api.dev.name.com`, username ends in `-test`): use for development.
  - **Production** (real domains, real money): do not use until management approves going live.

## Token safety
- The first tokens were shown in a screenshot, so treat them as exposed: **revoke the production token and regenerate the test token**.
- Store tokens only in `.env` (already in `.gitignore`).
- Never paste tokens in chats, screenshots, WhatsApp, tickets or code.

## .env values
```
NAMECOM_USERNAME=<your-email>-test
NAMECOM_TOKEN=<new test token>
NAMECOM_API_URL=https://api.dev.name.com
```

## Next steps
1. Build prototype: domain search + price, sandbox registration, list domains.
2. Put Name.com calls behind a registrar adapter; add a fake adapter.
3. Track each request in an `operations` table (SUBMITTING → CONFIRMED / REJECTED / UNKNOWN_OUTCOME).

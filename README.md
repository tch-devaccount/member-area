# The Cyber Hut: Member area

Vendor matrix, market intelligence, reports and training for `member.thecyberhut.com`.
Static front end plus Netlify Functions. Data lives in the **Matrix Map** Google Sheet; payments and entitlement come from **Stripe**; logins use **Netlify Identity**.

## Layout

```
public/                  Everything the browser can load (the only published folder)
  index.html             Sign-in page and the app
  analyst.html           Internal analyst workbench (analyst role only)
  auth.html              Landing page for email confirmation links
  assets/                Images
  emails/                Identity email templates (invite, confirmation, recovery)
netlify/functions/       Server code. Never published as files.
netlify.toml             Publish folder, function settings, security headers
.env.example             The environment variables the functions need
```

Only `public/` is served. Function source, config and this README are not.

## Environment variables

Set these in Netlify under Project configuration, Environment variables. See `.env.example`.

| Variable | Used by |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_KEY` | All functions that read or write the sheet |
| `GOOGLE_SPREADSHEET_ID` | The Matrix Map sheet |
| `STRIPE_SECRET_KEY` | Checkout, customer portal, entitlement check |
| `STRIPE_WEBHOOK_SECRET` | Webhook signature check |
| `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_ANNUAL` | Checkout |
| `ANTHROPIC_API_KEY` | Analyst workbench only |

Use Stripe **test** keys on staging and preview deploys, and live keys only on production.

## First-time setup

1. **Repository:** create a private GitHub repository and push this folder to it.
2. **Netlify:** add a new project from that repository. Leave the build command empty. The publish folder (`public`) and functions folder come from `netlify.toml`.
3. **Environment variables:** add them as above, then redeploy.
4. **Google Sheet:** share the Matrix Map sheet with the service account's email address (Editor). Run **Setup Sheets** once from the analyst page to create the Evidence and Claims tabs.
5. **Identity:** enable it in Project configuration, set registration to **Open**, and point the email templates at `/emails/confirmation.html`, `/emails/invite.html` and `/emails/recovery.html`.
6. **Stripe:** add a webhook endpoint at `https://<your-domain>/.netlify/functions/webhook` for `checkout.session.completed` and `customer.subscription.deleted`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`. Make sure the Customer Portal is enabled.
7. **Analyst access:** in Identity, give your own user the `analyst` role (app metadata `{"roles":["analyst"]}`).
8. **Domain:** add `member.thecyberhut.com` as the project's primary domain. The site works on any domain, because nothing in the code hardcodes one.

## Working practice

- `main` is production. Work on a branch: Netlify builds a preview deploy for it, so you can test before merging.
- Anything that changes access rules (the `data` function) needs a test with a free account and a premium account before merging.
- Never commit secrets. `.gitignore` already excludes `.env` files.

## Status

Carried across from the original matrix site unchanged in behaviour, except:
- the publish folder is now `public/`
- the sign-in page is new
- no domain is hardcoded
- the Apps Script files, old HTML prototypes and unused functions were left behind

Still to do: tab shell with free and premium gating (this removes the 7-day trial logic in `data` and `identity-signup`), reduced Market tab, dashboard, then vendor tracking and the report and training library.

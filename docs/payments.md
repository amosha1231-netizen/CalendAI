# Payments

CalendAI sells one thing: **Pro**, a monthly subscription that tops the user's
AI credits up to `PRO_MONTHLY_CREDITS` (default 3000) on every paid month.
A one-time credit pack (default 1500) is still sold on the web.

## How AI requests are charged

All prices and allowances live in one file: `backend/config/pricing.js`.

Each AI request costs `real provider cost (USD) × markup (3) × 1000` points.
The real cost is what OpenRouter actually charged for that call (`usage.cost`),
so a price change at the provider is passed on automatically. If OpenRouter
reports no cost, the tokens are priced from OpenRouter's live model price list
(refreshed every 6 hours by `services/modelPricing.js`), and only if that is
unreachable, from the fallback table in `config/pricing.js`.

A typical request costs ~$0.004, so ~12 points. A Pro user who uses all 3,000
points costs at most $1 of AI (~₪3.7) against ~₪21 net from ₪29.

Env overrides (no code change needed): `OPENROUTER_MARKUP_MULTIPLIER`,
`PRO_MONTHLY_CREDITS`, `SIGNUP_CREDITS`, `CREDIT_PACK_CREDITS`.

If a request's price is more than the user's remaining balance, the answer is
still delivered and the balance goes to 0 (never negative); the next request
is refused.

Accounts created before the pricing change got a 100-point gift instead of 300.
`backend/scripts/grantSignupDifference.js` gives them the missing 200 once
(dry run by default; pass `--before=<deploy time> --apply`).

| Where | How | Backend entry point |
|---|---|---|
| Website | Paddle overlay checkout (`product: 'pro'` or `'credits'`) | `POST /api/payments/paddle` |
| Website (until Paddle is set) | Lemon Squeezy checkout | `POST /api/payments/webhook` |
| iOS app | Apple in-app purchase through RevenueCat | `POST /api/payments/revenuecat-webhook` |
| Android app | Google Play Billing through RevenueCat | `POST /api/payments/revenuecat-webhook` |

All three write the same fields on the user: `proExpiresAt` (Pro is on while
it is in the future), `proSource`, and the credits. The logic lives in
`backend/services/subscriptions.js`. Credit grants are idempotent per
webhook event (`ProcessedPaymentEvent`).

Store rules: inside the native apps never show the web price, the web
checkout, or a link to it. A user who paid on the web is simply Pro in the app.

## Paddle (website)

Lemon Squeezy stops processing payments on 2027-03-31. Stripe does not support
Israeli businesses, so the website moves to Paddle Billing, a merchant of
record (receipts, VAT / sales tax, payout to an Israeli bank). It is the same
Paddle account PausePlay uses; code follows PausePlay's `server/src/paddle.js`.
Code: `backend/services/paddle.js`, `frontend/src/utils/lemonCheckout.js`
(`openPaddleCheckout`). Each product switches to Paddle as soon as its price
id and the client token are set; until then it is still sold through Lemon.

In Paddle (Catalog):
1. Product **CalendAI Pro** with a monthly price (₪29, billing cycle 1 month).
2. Product **CalendAI credit pack** with a one-time price (no billing cycle).
3. Checkout → Website approval: add `www.calendai.org` (and the Render URL
   if the site is also opened there).
4. Developer tools → Notifications: a new destination for CalendAI,
   URL `https://calendai-backend-dfmi.onrender.com/api/payments/paddle`, events
   `transaction.completed`, `subscription.created`, `subscription.activated`,
   `subscription.updated`, `subscription.resumed`, `subscription.past_due`,
   `subscription.paused`, `subscription.canceled`.
   Events for PausePlay's products reach it too and are ignored by price id.

Render env (backend `calendai-backend`):

| Variable | Value | Secret |
|---|---|---|
| `PADDLE_CLIENT_TOKEN` | client-side token (`test_…` sandbox, `live_…` live) | public, but paste it yourself |
| `PADDLE_PRICE_PRO` | `pri_…` of the monthly Pro price | no |
| `PADDLE_PRICE_CREDITS` | `pri_…` of the credit pack price | no |
| `PADDLE_WEBHOOK_SECRET` | secret key of the CalendAI notification destination | yes |
| `PADDLE_API_KEY` | optional, API key with read access to prices, so the packages screen shows the price | yes |
| `PAYMENT_MANAGE_LINK` | optional, Paddle customer portal link for "manage subscription" | no |

The sandbox (sandbox-vendors.paddle.com) has its own token, prices and
destination secret; switch all of them together when going live.
Refunds are made in Paddle (Transactions → refund); credits already granted
are not taken back automatically.

## Lemon Squeezy (website, until 2027-03-31)

1. Create a product with a **monthly subscription** variant (e.g. ₪29).
2. Set `LEMON_SQUEEZY_PRO_VARIANT_ID` on Render to that variant id.
   Until it is set, the "Upgrade to Pro" button keeps selling the credit pack.
3. In Settings → Webhooks, add these events to the existing webhook:
   `order_created`, `subscription_created`, `subscription_updated`,
   `subscription_cancelled`, `subscription_resumed`, `subscription_expired`,
   `subscription_paused`, `subscription_unpaused`, `subscription_payment_success`.

## App Store and Google Play (apps)

**Currently off** (`VITE_IAP_ENABLED=false` in `frontend/.env.capacitor`):
the first store release is web-payment only. Do the steps below when turning
in-app purchase on.

Store setup, RevenueCat project, API keys and the webhook are shared with
the credit packs: follow `docs/in-app-purchases.md` first. For Pro, add:

1. **App Store Connect**: an **auto-renewable subscription** in a
   subscription group, e.g. `calendai_pro_monthly`, monthly.
2. **Play Console**: a **subscription** with a monthly base plan, same id.
3. **RevenueCat**: import the product from both stores, create the
   entitlement **`pro`** and attach it, and add a monthly package to the
   current offering next to the credit packs. The in-app sheet shows the
   subscription with its period, the auto-renew terms and "Restore purchases".
4. **Render**: `REVENUECAT_SECRET_KEY` = RevenueCat secret API key (v1).
   Used by `POST /api/payments/revenuecat-sync` so Pro turns on right after
   a purchase or restore. Optional `REVENUECAT_ENTITLEMENT_ID` if the
   entitlement is not called `pro`.

The same webhook (`backend/routes/revenuecatRoutes.js`) sends subscription
events (they carry `expiration_at_ms`) to `services/subscriptions.js`; credit
packs keep their own path. A store refund of the subscription
(`CANCELLATION` with `cancel_reason: CUSTOMER_SUPPORT`) ends Pro at once.

Test with sandbox testers (Apple) and license testers (Play) before release.

## Friend invites (free Pro month, then a friend discount)

- The owner (OWNER_EMAILS) makes personal links at `/admin/invites`. Each link gives one friend 30 days of Pro (no card), is valid 30 days, and works once. Only Google / Apple accounts can redeem, once per account (`backend/services/friendInvites.js`).
- Optional env on Render: `PADDLE_FRIEND_DISCOUNT_CODE` — the code of a Paddle discount (Catalog → Discounts; e.g. 50%, recurring for 3 billing periods, restricted to the Pro price). Friends who have not paid yet get it on the Pro checkout until 60 days after their free month ends.

### Open promotion (free month for every new Google/Apple sign-up)

Off by default. Set on Render: `FRIEND_PROMO_ACTIVE=true` (turn off by removing it or setting `false`). Limits: `FRIEND_PROMO_MAX_TOTAL` (default 200 free months in all) and `FRIEND_PROMO_PER_IP_PER_DAY` (default 3). Only accounts created in the last 3 days and signed in with Google/Apple can claim, once per account; the friend discount (`PADDLE_FRIEND_DISCOUNT_CODE`) applies to them after the month, like for personal links. Personal links keep working.

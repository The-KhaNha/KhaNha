# Deployment

Environments, configuration, database changes and production setup. The environment diagram is in
[ARCHITECTURE.md](ARCHITECTURE.md#2-environments-and-configuration). Day-to-day local start-up is in the
[README](../README.md#quick-start).

> Production is changed only by the user or by deploy-production after the user approves it, never by an agent or a
> test run. A release's migrations are pushed by that pipeline ([Applying migrations](#applying-migrations)); an agent
> never runs `pnpm run db:push:production` or a production seed, and `pnpm run seed --production` is the user's alone.
> Tests run against local Supabase only ([TESTING.md](TESTING.md#the-test-target-guard-server)).

## Environments

| Environment  | Supabase project                                                                                               | Used by                                           |
| ------------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `local`      | Docker stack from `pnpm run db:start` (`http://127.0.0.1:54321`)                                               | day-to-day development, `./start.sh`, `pnpm test` |
| `staging`    | `xkddnlxeeizaqpefhqlv` (`https://xkddnlxeeizaqpefhqlv.supabase.co`)                                            | shared testing before release                     |
| `production` | a second hosted project; its ref is `PRODUCTION_REF` in `server/scripts/db-push.sh` (created 21 November 2026) | the live app                                      |

Each environment is a separate Supabase project with its own database, users and keys. Project refs are not secret:
they are the subdomain of the project URL (`server/scripts/db-push.sh`).

### Hosted environments

Where the app runs outside a laptop, as decided for P8 ([ROADMAP.md, P8](../plans/ROADMAP.md#p8--infrastructure-and-delivery),
[ADR-007](adr/007-pilot-on-ec2-compose.md), [ADR-011](adr/011-free-tiers.md)). Production is live since 22 November 2026. How to bootstrap, plan and apply it: [infra/README.md](../infra/README.md).

| What        | Decision                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hosted      | **production**, and **staging** once `infra/terraform/envs/staging` is applied (P8, brought forward): the same shape at `staging.khanha.in`, `staff.staging.khanha.in` and `admin.staging.khanha.in`, logs but no alarms ([infra/README.md "Staging"](../infra/README.md#staging)). Until its first deploy, staging is the Supabase staging project with the app run locally against it (`./run.sh staging`) |
| Account     | one AWS account, the one holding the credits; every account-specific value is a variable, so the setup can move to another account                                                                                                                                                                                                                                                                           |
| Region      | `ap-south-1` (Mumbai), the Supabase projects' region                                                                                                                                                                                                                                                                                                                                                         |
| Domain      | `khanha.in`; three hosts, one build: the apex for customers, `staff.` for the board and Manage (`/staff`), `admin.` for `/admin` ([The three hosts](#the-three-hosts))                                                                                                                                                                                                                                       |
| Size        | one EC2 `t4g.micro` (arm64, 1 GB, standard CPU credits) running `web`, `api`, `worker` and `reconciler` with compose, behind CloudFront; no load balancer                                                                                                                                                                                                                                                    |
| Budget      | about $11 a month planned (Mumbai prices), $35 a month at most, with an alert at 50%, 80% and 100%; paid from credits that expire on 18 February 2027                                                                                                                                                                                                                                                        |
| Who changes | Terraform applies and deploys are pipeline runs that wait for the user's approval; migrations and seeds stay the user's (above)                                                                                                                                                                                                                                                                              |

### API and client must point at the same project

Access tokens are signed per project. A token from one project fails verification in an API pointed at another, and
the user sees "Your session has expired. Please sign in again." So:

- `server/.env` → `SUPABASE_URL` (and `APP_ENV`) and
- `client/.env.<mode>` → `VITE_SUPABASE_URL`

must name the same project. `start.sh` enforces this for local and staging by reading `APP_ENV` from `server/.env`
and starting Vite in the matching mode (`local` → `pnpm run dev`, `staging` → `pnpm run dev:staging`). It refuses
`APP_ENV=production`.

## Server environment variables

Read from `server/.env` (copy `server/.env.example`) or the host's environment. Validated at start-up by
`server/src/utils/env.ts`: on any problem the process prints `Invalid environment configuration. Check server/.env
(see .env.example):` with one line per variable and exits with code 1.

| Variable                                                                                                                                                                                                                                                                                               | Required                         | Default                                                                                                          | Rule                                                                                                                                                                                                  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                                                                                                                                                                                                                                                                                              | yes                              |                                                                                                                  | `local`, `staging` or `production`                                                                                                                                                                    | which project this process talks to; `start.sh` picks the client mode from it; `pnpm run seed` refuses the demo reset on `production`; logger output and default level                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SUPABASE_URL`                                                                                                                                                                                                                                                                                         | yes                              |                                                                                                                  | a URL                                                                                                                                                                                                 | the project URL, e.g. `http://127.0.0.1:54321` or `https://<ref>.supabase.co`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `SUPABASE_SECRET_KEY`                                                                                                                                                                                                                                                                                  | yes                              |                                                                                                                  | starts with `sb_secret_` (legacy JWT keys are rejected)                                                                                                                                               | the project's secret key (Project Settings → API Keys). Bypasses RLS. Never in the client or git                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `NODE_ENV`                                                                                                                                                                                                                                                                                             | no                               |                                                                                                                  | any                                                                                                                                                                                                   | `production` in the API image (set by the Dockerfile): turns the pretty log transport off, so logs are JSON lines                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `SUPABASE_JWKS_URL`                                                                                                                                                                                                                                                                                    | no                               | derived from `SUPABASE_URL`                                                                                      | a URL                                                                                                                                                                                                 | where to fetch the token signing keys when `SUPABASE_URL` is plain `http` on a host other than localhost (a container reaching the local stack at `host.docker.internal`); see [Containers](#signed-in-requests-from-a-container-supabase_jwks_url)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SESSION_IDLE_DAYS`                                                                                                                                                                                                                                                                                    | no                               | `7`                                                                                                              | integer 1–90                                                                                                                                                                                          | days a sign-in survives without use, served as `session.idleDays` by `GET /api/config`; must equal `auth.sessions.inactivity_timeout` in `supabase/config.toml` (hosted Supabase Free has none, ADR-011) ([CONFIGURATION.md](CONFIGURATION.md#deployment-settings))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `PORT`                                                                                                                                                                                                                                                                                                 | no                               | `8000`                                                                                                           | positive integer                                                                                                                                                                                      | API port. `start.sh` reads it for its probes and passes it to the web app's dev proxy (`VITE_API_PROXY_TARGET`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `WORKER_HEALTH_PORT`                                                                                                                                                                                                                                                                                   | no                               | `8001`                                                                                                           | positive integer                                                                                                                                                                                      | The worker process's `GET /health` port ([JOBS.md](JOBS.md#the-worker-process)); the API never listens on it. `start.sh` probes and frees it like `PORT`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PROCESS_METRICS_LOG_MS`                                                                                                                                                                                                                                                                               | no                               | `300000`                                                                                                         | 10000–3600000                                                                                                                                                                                         | the period of the "Process metrics" line ([LOGGING.md](LOGGING.md#shipping-and-the-metrics-line)); the alarms' periods ([Alarms](#alarms-and-the-dashboard)) assume the default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `PUBLIC_READ_TTL_MS`                                                                                                                                                                                                                                                                                   | no                               | `10000`                                                                                                          | integer 0–600000                                                                                                                                                                                      | how long public reads (menu, store, site settings) stay in the per-process cache (`utils/cache.ts`); 0 turns it off. Another instance may serve an admin's change up to this late                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TRUST_PROXY_HOPS`                                                                                                                                                                                                                                                                                     | no                               | `0`                                                                                                              | integer 0–10                                                                                                                                                                                          | proxies in front of the API whose `X-Forwarded-For` Express trusts for `req.ip` (`app.set('trust proxy', …)`); compose sets 1 for its nginx. 0 means `req.ip` is the socket peer and cannot be spoofed. **Production: at least 1**, or the API and worker refuse to start                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `CLIENT_ORIGIN`                                                                                                                                                                                                                                                                                        | no                               | `http://localhost:5173`                                                                                          | a URL, or a comma-separated list of URLs                                                                                                                                                              | the origins CORS allows. **Production: every entry `https`**, or the API and worker refuse to start; production lists its three hosts ([The three hosts](#the-three-hosts))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_IP_MAX`, `RATE_LIMIT_WRITE_MAX`, `RATE_LIMIT_REGISTER_MAX`, `RATE_LIMIT_CLIENT_ERRORS_MAX`, `RATE_LIMIT_INVITE_ACCEPT_MAX`, `RATE_LIMIT_UPLOAD_MAX`, `RATE_LIMIT_PICKUP_VERIFY_MAX`, `RATE_LIMIT_WEBHOOK_MAX`, `RATE_LIMIT_COMPLAINT_MAX`, `RATE_LIMIT_REVIEW_MAX` | no                               | `60000`, `600`, `30`, `10`, `30`, `10`, `20`, `30`, `600`, `5`, `10`                                             | integers; window 1000–3600000, limits ≥ 0 (0 = off)                                                                                                                                                   | the API's rate limits per fixed window: per signed-in account (else per address) on all of `/api`, per signed-in user on writes, per address on `POST /auth/register` and on `POST /client-errors`, per signed-in user on `POST /me/invites/accept` and on starting a photo upload and on pickup code checks (`verify-pickup`, `collect`) and writing a complaint and a review, per address on `POST /webhooks/:provider` (payment providers' calls, ahead of the flood limiter) ([CONFIGURATION.md](CONFIGURATION.md#deployment-settings), [API.md](API.md#headers-and-limits)). Counted per process                                                                                                                                                                                                                         |
| `MEDIA_STORAGE`                                                                                                                                                                                                                                                                                        | no                               | `local` when `APP_ENV=local`, else `s3`                                                                          | `s3` or `local`; `local` refused when `APP_ENV=production` (the API and worker exit; the seed still runs)                                                                                             | where uploaded photos live (P3.3, ADR-006): S3 behind CloudFront, or a folder for development, served at `/media/*` ([API.md](API.md#photo-uploads))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `MEDIA_BUCKET`, `AWS_REGION`, `MEDIA_S3_ENDPOINT`, `MEDIA_UPLOAD_ORIGIN`                                                                                                                                                                                                                               | for `s3`                         | –, `ap-south-1`, –, –                                                                                            | a bucket name, a region, URLs                                                                                                                                                                         | the `s3` store ([Media storage](#media-storage)): its bucket (unset: every media call is a 503 and the API still starts, but the seed refuses to run), its region, an S3-compatible server instead of AWS (RustFS; unset on AWS), and the browser's view of that server when it differs from the API's (compose). Credentials: the SDK's default chain (the instance role on AWS; `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` for RustFS)                                                                                                                                                                                                                                                                                                                                                                                   |
| `MEDIA_LOCAL_DIR`                                                                                                                                                                                                                                                                                      | no                               | `.media`                                                                                                         | a path                                                                                                                                                                                                | the folder `local` photos are written to (gitignored)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PAYMENT_PROVIDER`                                                                                                                                                                                                                                                                                     | no                               | `none` when `APP_ENV=production`, else `fake`                                                                    | `none`, `fake`, `cashfree` or `razorpay`; `fake` and `cashfree` refused when `APP_ENV=production` (the API and worker exit; the seed still runs), `razorpay` there only with live keys (`rzp_live_…`) | which payment provider new checkouts use (P5.1, [PAYMENTS.md](PAYMENTS.md)). `none`: every checkout is 409 `PAYMENTS_NOT_ENABLED` and the rest of the API is unaffected. `fake`: a provider of our own that marks orders paid with no money, with its payment page at `/api/fake-gateway/*`. `razorpay`: the provider, test keys on staging and local, live keys in production, where only stores with the `real_payments` flag take money ([Razorpay](PAYMENTS.md#razorpay-the-test-mode-spike)). `razorpay` is interim; `cashfree` is the planned provider, refused in production until it is ready ([PAYMENTS.md](PAYMENTS.md#choosing-a-provider)). Production sets it to `razorpay` in `infra/terraform/envs/production/main.tf` (Sakura Corner go-live, January 2027); its live keys go in the secret before that apply |
| `PICKUP_CODE_SECRET`                                                                                                                                                                                                                                                                                   | no                               | `local-pickup-code-secret-0123456789abcdef` when `APP_ENV=local`, else unset                                     | a string of at least 32 characters; generate with `openssl rand -hex 32`                                                                                                                              | derives each order's 6-digit pickup code (P6.2, [CONFIGURATION.md](CONFIGURATION.md#deployment-settings)). Unset outside local, pickup codes are off: no code is shown, `QR` and `CODE` collection is 409 `PICKUP_CODES_OFF` and staff hand over by name and token. Set it on staging and production before turning `pickup_qr` on. **Rotating it changes every code on screen** (a customer holding the old card is refused): rotate outside trading hours                                                                                                                                                                                                                                                                                                                                                                   |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                                                                                                                                                                                                                                               | no                               | unset                                                                                                            | all three or none (the API refuses to start with one or two); the subject is a `mailto:` or `https://` URL                                                                                            | the Web Push key pair and the operator's contact (P6.3, [CONFIGURATION.md](CONFIGURATION.md#deployment-settings)). Unset: push is off and `GET /api/config` answers `push: null`, while the in-app notifications still work. The private key is a secret. How to make and place them: [Web Push keys](#web-push-keys)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `WHATSAPP_PROVIDER`                                                                                                                                                                                                                                                                                    | no                               | `none` when `APP_ENV=production`, else `fake`                                                                    | `none`, `fake` or `meta`; `fake` refused when `APP_ENV=production` (the API and worker exit)                                                                                                          | who sends WhatsApp messages (P7-B.3a, [WhatsApp](#whatsapp)). `none`: the webhook is 404 and nothing is sent. `fake`: an in-memory sender and `POST /api/fake-whatsapp/inbound`. `meta`: Meta's Cloud API, needing the three secrets below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`                                                                                                                                                                                                                                | with `meta`                      | the app secret and verify token: a published value when `APP_ENV=local`, else unset; the token unset             | `meta` refuses to start without all three; the app secret and verify token at least 16 characters                                                                                                     | the system user's token, the app secret that signs each webhook, and the token Meta echoes when it verifies the webhook. All three are secrets ([WhatsApp](#whatsapp))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `WHATSAPP_PLATFORM_PHONE_NUMBER_ID`, `AUTH_SMS_HOOK_SECRET`                                                                                                                                                                                                                                            | with phone codes                 | the number id: a placeholder when `APP_ENV=local`, else unset; the secret: the published local value, else unset | `AUTH_SMS_HOOK_SECRET` is `v1,whsec_<base64>`                                                                                                                                                         | the platform number that sends phone codes, and the Send SMS hook's signing secret (a secret). Unset, no phone code can be sent ([WhatsApp](#whatsapp))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `WHATSAPP_PLATFORM_NUMBER`                                                                                                                                                                                                                                                                             | for the shared number            | `910000000001` when `APP_ENV=local`, else unset                                                                  | 10 to 15 digits with the country code                                                                                                                                                                 | the platform number's own digits (P16): the chat link of cafés on the shared KhaNha number. Unset, they offer no link and link codes are 409 ([WhatsApp](#whatsapp))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `RATE_LIMIT_WHATSAPP_INBOUND_MAX`                                                                                                                                                                                                                                                                      | no                               | `30`                                                                                                             | integer ≥ 0 (0 = off)                                                                                                                                                                                 | inbound WhatsApp messages handled per sender per `RATE_LIMIT_WINDOW_MS`; the rest are dropped ([CONFIGURATION.md](CONFIGURATION.md#deployment-settings))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `RATE_LIMIT_WHATSAPP_WEBHOOK_MAX`                                                                                                                                                                                                                                                                      | no                               | `6000`                                                                                                           | integer ≥ 0 (0 = off)                                                                                                                                                                                 | requests per address per `RATE_LIMIT_WINDOW_MS` to Meta's webhook, in place of `RATE_LIMIT_IP_MAX` there ([CONFIGURATION.md](CONFIGURATION.md#deployment-settings))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `FAKE_GATEWAY_SECRET`                                                                                                                                                                                                                                                                                  | no                               | `local-fake-gateway-secret` when `APP_ENV=local`, else unset                                                     | a string of at least 16 characters                                                                                                                                                                    | signs the fake provider's webhooks (HMAC-SHA256). Unset outside local, the fake signs nothing and verifies no webhook. Set it on staging when checkouts there are paid through the fake; unused in production                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ADMIN_MFA_REQUIRED`                                                                                                                                                                                                                                                                                   | no                               | `true`                                                                                                           | `true` or `false`                                                                                                                                                                                     | admins need an authenticator code (`aal2`) for any admin power ([PERMISSIONS.md](PERMISSIONS.md#admin-second-factor)). **Production: refused when `false`** ("a leaked admin password alone would change the whole site"). Set `false` in `server/.env` to skip it locally                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GIT_COMMIT`                                                                                                                                                                                                                                                                                           | no                               | `unknown`                                                                                                        | non-empty string                                                                                                                                                                                      | the commit the build came from; reported by `GET /api/health`. Set by the image build (`--build-arg GIT_COMMIT`). **Production: required**, or the API and worker refuse to start                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `KEEP_ALIVE_TIMEOUT_MS`                                                                                                                                                                                                                                                                                | no                               | `65000`                                                                                                          | positive integer                                                                                                                                                                                      | idle keep-alive timeout; must exceed the load balancer's idle timeout (60 s on an ALB), or Node closes a connection the balancer is about to reuse and the request fails with a 502. `headersTimeout` is set 1 s above it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `LOG_LEVEL`                                                                                                                                                                                                                                                                                            | no                               | `debug` on `local`, else `info`                                                                                  | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent`                                                                                                                                          | minimum log level (see [LOGGING.md](LOGGING.md#tuning-per-environment))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SEED_STAFF_PASSWORD`, `SEED_ADMIN_PASSWORD`, `SEED_CUSTOMER_PASSWORD`, `SEED_OWNER_PASSWORD`                                                                                                                                                                                                          | seed on staging                  |                                                                                                                  | 12+ characters each                                                                                                                                                                                   | read only by `pnpm run seed` (the API never needs them): the staging passwords of the demo accounts (the two brand owners share `SEED_OWNER_PASSWORD`); local uses the ones published in [README.md](../README.md#test-accounts). On staging the seed refuses to run (before wiping anything) and names the missing ones                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`                                                                                                                                                                                                                                                               | when `PAYMENT_PROVIDER=cashfree` | unset                                                                                                            | Cashfree's test App ID and Secret Key                                                                                                                                                                 | the Cashfree sandbox adapter's keys ([PAYMENTS.md](PAYMENTS.md#cashfree-the-sandbox-spike)). Secrets: the staging secret or an untracked `server/.env`, never the repository or a log                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `CASHFREE_ENV`                                                                                                                                                                                                                                                                                         | no                               | `sandbox`                                                                                                        | `sandbox` only, in every `APP_ENV`                                                                                                                                                                    | which Cashfree environment the keys belong to; production refuses the provider until G1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `RECONCILER_HEALTH_PORT`                                                                                                                                                                                                                                                                               | no                               | `8002`                                                                                                           | positive integer                                                                                                                                                                                      | The reconciler process's `GET /health` port ([JOBS.md](JOBS.md#the-reconciler)); its own, so the worker and the reconciler run side by side on one machine. `start.sh` does not start the reconciler                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`                                                                                                                                                                                                                                    | when `PAYMENT_PROVIDER=razorpay` | unset                                                                                                            | a test key (`rzp_test_…`) on local and staging and a live one (`rzp_live_…`) only in production, its secret, and the webhook secret                                                                   | the Razorpay test-mode adapter's keys ([PAYMENTS.md](PAYMENTS.md#razorpay-the-test-mode-spike)). The two secrets: the staging secret or an untracked `server/.env`, never the repository or a log                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

`server/.env.example` holds the local stack's default values; the local secret key there is the Supabase CLI's
fixed local default, printed by `pnpm run db:start`. Hosted keys go in `server/.env` (staging) or the host's
environment (production), never in git.

Other variables read outside `env.ts`:

| Variable                                                  | Read by                                                   | Purpose                                                                                                                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_DB_PASSWORD`                                    | Supabase CLI in `db-push.sh`                              | the hosted database password, instead of the interactive prompt                                                                                                                           |
| `TEST_TARGET`, `ALLOW_STAGING_TESTS`, `TEST_STAGING_HOST` | `server/test/setup/target.ts`, `server/vitest.config.mts` | which project a test run may touch; on `TEST_TARGET=staging`, `TEST_STAGING_HOST` must be set and match `SUPABASE_URL`'s host (see [TESTING.md](TESTING.md#the-test-target-guard-server)) |

### TRUST_PROXY_HOPS on AWS

Staging and production set **2** (`infra/terraform/envs/*/main.tf`): a request passes CloudFront, which appends the
client's address to `X-Forwarded-For`, then the web container's nginx, which appends CloudFront's. Express trusts
those two hops from the right, so `req.ip`, the rate limits' `ip:` key, is the client's own address; 1 would give
CloudFront's (one key shared by everyone) and 3 whatever the client forged.

Measured on 14 December 2026, on both: a request carrying a forged `X-Forwarded-For: 1.2.3.4` reached nginx as
`"1.2.3.4, <the client's real address>"` from a CloudFront peer (the `web` log group), and on staging the flood
limiter's `RateLimit: remaining=` kept counting down one key through plain and forged requests alike. Re-measure
after any change in front of the API (a load balancer, a second proxy): send a forged header to
`/api/config?xff-probe=1` and read that line in `/khanha/<env>/web`.

### Web Push keys

Push needs one VAPID key pair per environment (P6.3). Generate it once, on your machine:

```bash
cd server && pnpm exec web-push generate-vapid-keys
```

It prints a public and a private key. Then:

- Put `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (for example `mailto:ops@your-domain`) in the API's and the
  worker's environment together: `server/.env` for local and staging, the host's environment for production, never in
  git. Both processes read them: the API serves the public key in `GET /api/config`, the worker signs the pushes.
- The private key is a secret: keep it with the other secrets (never in the client, a Terraform variable file in git or
  a log). Only the public key reaches the browser.
- Use a different pair per environment. **Changing a pair invalidates every saved subscription**: a device subscribed
  with the old public key is refused by its push service and has to turn push on again.
- Push stays off until all three are set **and** the `notifications_push` [flag](CONFIGURATION.md#feature-flags) is
  turned on for the audience. With the keys unset the app works as before and `push` in `/api/config` is `null`.

### WhatsApp

P7-B.3a, [ADR-013](adr/013-whatsapp-cloud-api.md). One Meta business account (the platform's) holds every café's
number, and one shared KhaNha number; the app talks to Meta's Cloud API.

1. **The app and its secrets.** In Meta's developer dashboard, a Business app with the WhatsApp product, under the
   platform's business portfolio. A system user with `whatsapp_business_messaging` and
   `whatsapp_business_management` gives the permanent `WHATSAPP_ACCESS_TOKEN`; App settings → Basic gives
   `WHATSAPP_APP_SECRET`; make `WHATSAPP_VERIFY_TOKEN` with `openssl rand -hex 16`. Put all three and
   `WHATSAPP_PROVIDER=meta` in the environment's secret, `khanha/staging/app` or `khanha/production/app`
   ([infra/README.md](../infra/README.md#changing-a-secret)). The API and the worker both read them.
2. **The webhook.** WhatsApp → Configuration: callback URL `https://<api host>/api/webhooks/whatsapp`, the verify
   token from step 1, then subscribe to the `messages` field. Meta calls `GET` once to verify; every message then
   arrives as a signed `POST`. nginx lets this one path carry 3 MB (`client/nginx/default.conf.template`). A passing
   verification does not prove the setup: subscribe the business account to the app with
   `POST /<WABA_ID>/subscribed_apps` (system user token), then confirm with `GET /<WABA_ID>/subscribed_apps`; the
   app should be listed.
3. **The templates.** Submit `order_confirmed` (body `{{1}}` the order, `{{2}}` the café, `{{3}}` the pickup
   time), `order_ready`, `order_cancelled` and `order_rejected` (`{{1}}` the order, `{{2}}` the café; `order_rejected` says the refund is on its way), category Utility, language
   English (`en`), each with one URL button "View order" to `https://<web host>/orders/{{1}}`. Nothing is sent with
   a name Meta has not approved: the send is refused and dead-lettered.
4. **A café's number.** Add the number to the business account (WhatsApp Manager → Phone numbers), verify it by SMS
   or call, and set its display name. Register it for the Cloud API: `POST /<PHONE_NUMBER_ID>/register` with
   `messaging_product: "whatsapp"` and a 6-digit two-step verification PIN you choose (token with
   `whatsapp_business_management`). The app never makes this call. Then in `/admin` → WhatsApp numbers, enter Meta's phone number id and the
   number (with the country code) for the store, status `PENDING` while Meta reviews it and `LIVE` once it can send.
   A café's own number is offered to customers and sends only while `LIVE`.
5. **Turning it on.** The `notifications_whatsapp` flag ships on; set `whatsappMonthlyTemplateCap` in the site
   settings above 0 (it ships at 0, so nothing is sent until an admin chooses a budget). Meta bills each delivered template
   message (marketing, utility, authentication), utility ones inside a chat the customer opened too since 1 October 2026
   (Meta's status webhooks mark them `regular`); replies inside that chat (service messages) are free for the first 1,000
   a number a month, then billed ([Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing), checked 2 January
   2027; India rates are in Meta's INR rate card).

6. **Phone codes (P15 part 07).** The platform's own number sends the code that proves a customer's phone, not a café's.
   Add it to the business account like a café's number (step 4) and put Meta's id for it in
   `WHATSAPP_PLATFORM_PHONE_NUMBER_ID`. Submit one **Authentication** template named `phone_code`, language English
   (`en`), with the code in its body and a copy-code button (Meta fills the text). In Supabase → Authentication →
   Sign In / Providers → **Phone**: turn the provider on, leave sign-ups off, keep **Confirm phone** on (off, Supabase
   confirms a new number with no code and `handle_phone_confirmed` would mark it verified), and if it asks for an SMS provider, pick any with placeholder values: the Send SMS hook below
   sends every code, ahead of any provider. Then
   Authentication → Hooks → **Send SMS**: type HTTPS, URL `https://<api host>/api/webhooks/auth-sms`, and generate the
   secret; put it (`v1,whsec_...`) in `AUTH_SMS_HOOK_SECRET`. Last, turn on the flag `verify_phone_to_order` on
   `/admin` ([CONFIGURATION.md](CONFIGURATION.md#feature-flags)) once a code arrives on a real phone. Locally
   `supabase/config.toml` already sets the provider and the hook (to `host.docker.internal:8000`) with the published
   secret, and the fake sender records the code ([API.md](API.md#whatsapp)).

7. **The shared KhaNha number (P16).** The platform number of step 6, with the display name KhaNha. Set
   `WHATSAPP_PLATFORM_NUMBER` (its digits with the country code) beside `WHATSAPP_PLATFORM_PHONE_NUMBER_ID` in the
   environment's secret; the webhook of step 2 and the templates of step 3 cover it. Then for each café with no number
   of its own, turn on "On the KhaNha number" in `/admin` → WhatsApp numbers; its QR code is in Manage → Profile.

Locally and in CI `WHATSAPP_PROVIDER` is `fake`: `POST /api/fake-whatsapp/inbound` plays Meta and the fake sender
records what would have been sent ([API.md](API.md#whatsapp)).

## Client environment variables

Vite loads `client/.env.<mode>`. The values are public (they ship in the JS bundle), so the per-mode files are
committed. Never put a secret key (`sb_secret_…`) in any client file.

| Variable                                                   | Required | Purpose                                                                                                                               |
| ---------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`                                        | yes      | the project the browser signs in to; same project as the API's `SUPABASE_URL`                                                         |
| `VITE_SUPABASE_PUBLISHABLE_KEY`                            | yes      | that project's publishable key (`sb_publishable_…`); RLS keeps it out of every table                                                  |
| `VITE_DEV_PORT`                                            | no       | the dev server port (default 5173, `strictPort`); `start.sh` reads it                                                                 |
| `VITE_API_PROXY_TARGET`                                    | no       | where the dev server proxies `/api` (default `http://localhost:8000`; `start.sh` sets it from `server/.env`'s `PORT` when unset)      |
| `VITE_REQUEST_TIMEOUT_MS`                                  | no       | the client's request timeout in ms (default 15000)                                                                                    |
| `VITE_CUSTOMER_HOST`, `VITE_STAFF_HOST`, `VITE_ADMIN_HOST` | no       | the three hosts as `location.host` has them; unset (local, CI): one origin, sections by path ([The three hosts](#the-three-hosts))    |
| `VITE_LOG_LEVEL`                                           | no       | `debug`, `info`, `warn`, `error` or `silent`; unset: `debug` in dev, `warn` in builds; `debug`/`info` are no-ops in production builds |

Types: `client/src/vite-env.d.ts`. Template: `client/.env.example`.

| File                      | Mode          | Used by                                          | In the repo                                      |
| ------------------------- | ------------- | ------------------------------------------------ | ------------------------------------------------ |
| `client/.env.development` | `development` | `pnpm run dev`                                   | yes                                              |
| `client/.env.staging`     | `staging`     | `pnpm run dev:staging`, `pnpm run build:staging` | yes                                              |
| `client/.env.production`  | `production`  | `pnpm run build`                                 | **no**, create it for the first production build |

`client/vite.config.ts` throws `Missing VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY for mode "<mode>". Create
client/.env.<mode> (see client/.env.example).` when either required variable is missing, for the dev server and for
builds alike. `client/src/lib/supabaseClient.ts` throws when it first loads for the same reason.

The client calls the API at `/api` on its own origin (`BASE_URL` in `client/src/services/api.ts`). Only the Vite dev
server proxies `/api` to `http://localhost:8000`. A production host has to serve the API under `/api` on the client's
origin (and set `CLIENT_ORIGIN` to that origin); the web image's nginx does exactly that ([Containers](#containers)).
In the web image, each of these values can also be set at start ([runtime environment](#web-image-runtime-environment)).

## Builds

| Package | Command                  | Output         | Notes                                                                                                                          |
| ------- | ------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| server  | `pnpm run build`         | `server/dist/` | `tsc -p tsconfig.build.json` (`src/` and `scripts/` only, tests never ship); run with `pnpm start` (`node dist/src/server.js`) |
| client  | `pnpm run build`         | `client/dist/` | `tsc --noEmit` then `vite build` in production mode; **requires `client/.env.production`**                                     |
| client  | `pnpm run build:staging` | `client/dist/` | same, with `client/.env.staging`                                                                                               |

`pnpm start` does not load `tsx`; it needs `pnpm run build` first. `server.ts` loads `dotenv/config`, so a
`server/.env` is read if present; on a host, set the variables in its environment instead.

### Moving the bundled photos to media

The demo menus and store covers name photos at `/images/<name>.jpg`. The files live in `server/scripts/seed-photos`
(12 JPEGs, 752 KB, copied into the API image); the web image no longer serves `/images/`, so a row still pointing there
shows nothing. `pnpm run migrate:media` (server/, P3.3 PR 12a and 12b) moves them to the media store of the
environment `server/.env` names: each (store, photo) that a menu item, an order line or a store cover still shows goes
through the worker's own variant code (400w and 900w WebP under `stores/<store>/variants/`), then `move_bundled_photo`
repoints that store's cover (its widest variant's URL only, as an uploaded cover keeps; the client derives the 400w
file), its menu items (URL and variants) and
its old order lines' snapshots (the same photo at a new address, so order history keeps it) in one transaction
([SCHEMA.md](SCHEMA.md#bundled-photos-migratemedia)). It is safe to repeat. `--check` changes nothing: it prints how many
rows (menu items, order lines and covers) still point at `/images/` and exits non-zero unless none do. Production needs
`--production`, and the user runs it.

The seed runs the same code, for the demo reset and for `seed --production` alike, so a fresh database never shows
`/images/`. It needs a media store: with `MEDIA_STORAGE=s3` and no `MEDIA_BUCKET` it stops before it changes anything,
and a failed upload stops it (not a warning) with an error that names `pnpm run migrate:media` (add `--production`) to
finish the move, since `seed --production` will not run twice. A row the seed does not own (a test's `/images/x.jpg`)
is only warned about. In a container, run it from `/app`
(`node dist/scripts/seed.js`), where `scripts/seed-photos` is.

**Release order for 12b.** The client that ships it no longer serves `/images/`, so every environment must be
migrated before it deploys. The cover-aware schema comes first: until `20261213194210_bundled_photo_covers.sql` is
applied, `bundled_photo_refs`, `move_bundled_photo` and `bundled_photo_row_count` ignore store covers, so
`migrate:media` leaves them and `--check` reports 0 while a cover still points at `/images/`. A deploy applies its
migrations and replaces the web image in one run, so the photo move cannot sit between the two there.

1. Staging: its menu items and order lines moved on 14 December 2026 (12a's script). The push that brings this
   migration also deploys the new client, so staging's covers show nothing until the user runs `migrate:media` there
   again, then `--check`.
2. Production, all by the user, in this order:
   1. `pnpm run db:push:production` from the release's commit (the cover-aware schema; the release's other migrations
      go with it, and they only add).
   2. `pnpm run migrate:media --production`, then `pnpm run migrate:media --production --check` until it reports 0
      rows.
   3. Deploy the release. Its migrate step finds nothing new; the host then takes the new web image. Until
      then production's old web image keeps serving `/images/`.
3. A new local or staging database is seeded through the same code and needs no step.

## Schema changes

Schema changes are SQL files in `server/supabase/migrations/`, applied in order everywhere. Once a migration has been
pushed, it is never edited: later changes go in a new file. That is why the init migration's comment still says
`npm run seed`, though the command is `pnpm run seed` now. The CLI records what it applied in each project's
`supabase_migrations` history table, so `db:push` only sends new files. Anything new must enable RLS and grant
explicitly (see [PERMISSIONS.md](PERMISSIONS.md#database)).

```bash
cd server
pnpm run db:new add_something       # creates supabase/migrations/<timestamp>_add_something.sql
pnpm run db:reset                   # local: rebuild the local database from all migrations (wipes local data)
pnpm run db:types                   # regenerate src/types/database.ts from the local database
pnpm run db:push:staging            # staging by hand; once the AWS staging runs, every green dev push that changes what staging runs migrates it
pnpm run db:push:production         # production by hand (user only); a release migrates in deploy-production
```

```mermaid
flowchart TD
  New["pnpm run db:new add_something<br/>→ supabase/migrations/timestamp_add_something.sql"] --> Write["Write the SQL<br/>(enable RLS + grant explicitly for anything new)"]
  Write --> Reset["pnpm run db:reset<br/>rebuild the local database from all migrations"]
  Reset --> Types["pnpm run db:types<br/>regenerate src/types/database.ts"]
  Types --> Code["Update services, run pnpm run typecheck,<br/>pnpm run seed, try it with ./start.sh"]
  Code --> PR["Commit migration + types + code"]
  PR --> Stg["pnpm run db:push:staging<br/>(supabase login once, DB password)"]
  Stg --> Verify["Point server/.env at staging (APP_ENV=staging), run ./start.sh, check"]
  Verify --> Release["Release PR merged into main, tags pushed"]
  Release --> Prod["deploy-production, after the approval:<br/>scripts/ci/deploy-migrate.sh pushes the migrations"]
  Prod --> Deploy["then deploys the API and web app that expect the new schema"]
```

`20260927094610_admin_settings_collected.sql` (the `ADMIN` role, `COMPLETED` → `COLLECTED`, `site_settings`) is
applied locally by `db:reset` already; staging needs `pnpm run db:push:staging` run once before a staging build (which
ships the renamed status and the admin dashboard) can be pointed at it.

`20261101131925_transitions_emit_events.sql` adds defaulted parameters (`p_actor`, `p_request_id`) to `place_order`
and `update_order_status`, so the API already deployed keeps working against it (its events carry no actor). Push the
migration first, then deploy the new API.

`20261220100400_drop_place_order.sql` (P5 PR 13) is the opposite case: it drops `place_order`, which the previous API's
`POST /api/orders` calls, so an environment's old API cannot place an order once it is applied. Staging has no real
customers: raise `min_client_version` to the client version that stops calling `POST /api/orders` (`PATCH /api/admin/settings`,
[API.md](API.md#client-version-gate)), then push the migrations and deploy the API together. That
raise is a user step. Production takes real money only at stores with the `real_payments` flag; every other store refuses checkout whatever its client.

`20261101201251_audit_log.sql` is additive: the new table and triggers need no new API. An API deployed before it
updates `site_settings` without the `x-actor` headers, so those audit rows are recorded as `SYSTEM`. Push the
migration first, then deploy the new API.

### Applying migrations

`server/scripts/db-push.sh <staging|production> [flags]` (extra flags go to the CLI, e.g. `pnpm run db:push:staging --
--dry-run` lists what it would apply):

1. `staging` uses `STAGING_REF`, `production` uses `PRODUCTION_REF`. Any other argument prints the usage and exits 1.
2. An empty ref stops with "PRODUCTION_REF is empty. Create the production project, then
   set it in server/scripts/db-push.sh."
3. For `production` it asks you to type `production`; anything else prints "Cancelled." and exits 1.
4. Prints `Environment: <staging|production> (<ref>)`, then runs `pnpm exec supabase db push --remote=<ref>` (without
   `--remote`, CLI 3 pushes to the local database). The CLI asks for the database password (or reads
   `SUPABASE_DB_PASSWORD`), lists the migrations it will apply, and asks before applying them. Its own
   `Target: … · production` line is Supabase's name for a project's main database, staging's included; the
   `Environment:` line is ours.

CI fails on any key or flag the Supabase CLI reports as deprecated (`ci.yml`, server-tests).

One-time: `pnpm exec supabase login` (opens the browser).

**In a production release** the pipeline pushes the migrations (the user's decision, 21 November 2026): the `deploy`
job of `deploy-production.yml`, behind the same approval as the code, after the images are pushed and smoked and
before the host deploy. `scripts/ci/deploy-migrate.sh` (tested in `scripts/ci/deploy-migrate.test.mjs`):

1. `--check`, early in the job, before any image is pushed: an empty `SUPABASE_ACCESS_TOKEN` or
   `SUPABASE_DB_PASSWORD` (secrets of the `production` Environment) stops the run with "Missing …", having changed
   nothing.
2. `supabase migration list --remote=<ref> --output-format json` against the release commit's
   `server/supabase/migrations` (`release/server`; the script itself is the workflow's). A version the database has
   and the release lacks means an older release is being redeployed: a **rollback skips**, pushes nothing, reverts
   nothing, and the job summary says "Migrations skipped: the database is ahead of this release (…)". If the release
   also has migrations the database lacks (a release cut from an older base than a rehearsed `dev` commit), the run
   **stops** with an `::error::` naming both sets and pushes nothing, so code never ships without its migration.
3. Otherwise `supabase db push --remote=<ref> --yes` (`--yes` because a hosted change has no prompt to ask on in CI).
   The CLI reads the token and the password from the environment; the script never prints them or puts them on a
   command line. The job summary records how many migrations were new.
4. A failed push fails the job before the host deploy starts. Files the CLI applied before the failing one stay.

**Jobs a migration adds wait for their code.** Between the push and the new containers (and after a rollback) the
database is ahead of the code. A pg_cron job that needs the new worker or API is gated on their heartbeats and starts by
itself once they run ([JOBS.md](JOBS.md#jobs-that-wait-for-their-processes)); nothing to switch on by hand.

**The fence.** `apply-release.sh` runs `fence-jobs.sh` before and after every start, the way back included: it deletes
the `process_heartbeats` rows through PostgREST (the host's `SUPABASE_URL` and `SUPABASE_SECRET_KEY`, the key in a header
file, never on a command line), so a gated job waits for a fresh beat. It narrows the handoff, it does not close it:
the outgoing containers can still beat while compose pulls, and work queued in that window stays queued
([JOBS.md](JOBS.md#jobs-that-wait-for-their-processes)). A release older than the
heartbeats never beats, so after a rollback to one its gated jobs stay paused, rather than trusting the newer processes'
last beat for two minutes. A fence that fails warns, and the release goes on. On a normal deploy the jobs pause until
the new processes' next beat (30 s at most). It reaches the host with the deploy document, so it is live once the
compute root has been applied (infra/README.md).

**Rolling back past P5 PR 18 (the deadlines release)** still loses two things: the older worker drops pickup reminders
already queued, and the older API refuses the full-refund cancel of an order flagged late before the rollback (staff can
still cancel it, and a store's cancel refunds in full). Money and order states stay correct. A version floor that refused
such a rollback is not added: it would also refuse the automatic undo of that release's own first deploy, leaving the
host on a candidate that never became ready.

**Fix forward.** Once migrations are in, nothing rolls them back. If the host deploy or the smoke fails afterwards,
the undo step puts the previous release's code back, on the new schema; expand and contract (migrations only add,
the API stays compatible with the deployed client, CLAUDE.md §2) is what makes that safe. A broken migration is
repaired by a new migration in a new release. A rehearsal ([Rehearsals](#rehearsals)) migrates too: its code needs
its schema.

```mermaid
flowchart TD
  Approve["deploy job, after the approval"] --> Check{"SUPABASE_ACCESS_TOKEN and<br/>SUPABASE_DB_PASSWORD set?"}
  Check -->|"no"| Stop1["Fail before any image is pushed"]
  Check -->|"yes"| Images["Push the images, smoke the pushed tags"]
  Images --> List["supabase migration list<br/>(the release's migrations)"]
  List --> Ahead{"the database has versions<br/>the release lacks?"}
  Ahead -->|"yes: a rollback"| Skip["Skip: nothing pushed, nothing reverted,<br/>the job summary says so"]
  Ahead -->|"no"| Push["supabase db push --yes"]
  Push -->|"fails"| Stop2["Fail: the host deploy never starts"]
  Push -->|"ok"| Host["Deploy to the host, smoke"]
  Skip --> Host
  Host -->|"fails"| Undo["Previous code back, on the new schema (fix forward)"]
```

## Seeding

Code: `server/scripts/seed.ts`. It seeds whichever project `server/.env` points at.

```mermaid
flowchart TD
  Run["pnpm run seed [-- --production]"] --> E{"APP_ENV"}
  E -->|"local / staging"| F1{"--production passed?"}
  F1 -->|"yes"| Err1["Fail: flag does not match APP_ENV"]
  F1 -->|"no"| Demo
  E -->|"production"| F2{"--production passed?"}
  F2 -->|"no"| Err2["Fail: the demo seed would wipe production"]
  F2 -->|"yes"| HasStore{"a store already exists?"}
  HasStore -->|"yes"| NoOp["Change nothing, edit the live menu in the dashboard"]
  HasStore -->|"no"| ProdSet["Create store + 11 menu items<br/>no accounts, no wipes"]
  ProdSet --> ProdPhotos["Move the photos to the media store<br/>(a failed upload or a missing seed photo stops the seed)"]
  ProdPhotos --> ProdMsg["Print how to add staff:<br/>dashboard Add user, then set profiles.role = STAFF in SQL"]

  subgraph Demo["Demo reset (local / staging)"]
    D0{"database_environment has a row?"} -->|"no"| ErrEnv["Refuse DEMO_RESET_REFUSED: treated as production"]
    D0 -->|"yes"| D1["rpc reset_demo_orders()<br/>TRUNCATE the ledger, complaints, order_item_modifiers, order_items, orders RESTART IDENTITY → next order 1001"]
    D1 --> D2["Upsert the single store"]
    D2 --> D3["Upsert 11 menu items by name (ids kept),<br/>reset stock: Cheese Toast 1, Brownie 2, Muffin 5,<br/>delete items no longer in the list"]
    D3 --> D4["For each test account (STAFF, ADMIN, CUSTOMER): auth.admin create or update<br/>(confirmed; published passwords on local, SEED_*_PASSWORD on staging),<br/>then set profile name, phone, role"]
    D4 --> D5["Delete every other Auth user (profiles cascade)"]
    D5 --> D6["Reset site_settings to defaults (20 / 100)"]
    D6 --> D6p["Move the photos to the media store<br/>(a failed upload or a missing seed photo stops the seed)"]
    D6p --> D7["Print summary + account roles (no emails/passwords, see README.md Test accounts)"]
  end
```

- **Demo reset** (`pnpm run seed`, `APP_ENV` local or staging): deletes every order and the whole ledger, restarts
  numbering at #1001, refuses a database with no `database_environment` row,
  updates the store, the 11 menu items and the three test accounts (staff, admin, customer) in place (their ids
  survive, so open browsers keep working), resets `site_settings` to its defaults (20 / 100), and deletes every
  other account.
- **Production setup** (`pnpm run seed --production`, `APP_ENV=production`): creates the store and menu only while
  production has no store. It creates no accounts and wipes nothing.
- **Photos, both:** the menus name photos in `server/scripts/seed-photos`. Before it changes anything the seed
  stops if `MEDIA_STORAGE=s3` has no `MEDIA_BUCKET`; at the end it moves the photos to the media store as
  `migrate:media` does. A failed upload, or a seed photo whose file cannot be read, stops the seed (the error names
  `pnpm run migrate:media` to finish); a row the seed does not own (a test's `/images/x.jpg`) is only a warning, and
  `migrate:media --check` is what finds such a row left on `/images/`
  ([above](#moving-the-bundled-photos-to-media)).

## Local and staging

- **Local**: `cd server && pnpm run db:start` (Docker) applies every migration. `cp server/.env.example server/.env`
  needs no edits. Then `./start.sh --seed` once, `./start.sh` after that. See the [README](../README.md#quick-start).
- **Staging, once**: `pnpm run db:push:staging`, then put the staging URL and secret key in `server/.env` with
  `APP_ENV=staging` and the four `SEED_*_PASSWORD`s (never the published demo passwords; see [server environment
  variables](#server-environment-variables)), and run `pnpm run seed` for the demo data.
- **Staging, once more (P5 PR 03):** after `20261130091824_ledger.sql` is pushed and before the next demo seed, the user
  marks the project in the staging SQL editor: `insert into public.database_environment (name) values ('staging');`.
  Without the row `reset_demo_orders()` refuses (`DEMO_RESET_REFUSED`) and the seed stops. Production never gets a row,
  so no demo reset can run there with the secret key alone. Local and CI databases are marked by `supabase/seed.sql`
  ([SCHEMA.md](SCHEMA.md#database_environment)).

### start.sh

```mermaid
flowchart TD
  S["./start.sh [--seed]"] --> Env{"server/.env exists?"}
  Env -->|"no"| X1["Exit: cp server/.env.example server/.env"]
  Env -->|"yes"| App{"APP_ENV"}
  App -->|"local"| Up{"http://127.0.0.1:54321 answers?"}
  Up -->|"no"| X2["Exit: cd server && pnpm run db:start"]
  Up -->|"yes"| ModeL["client script = dev"]
  App -->|"staging"| ModeS["client script = dev:staging"]
  App -->|"production"| X3["Exit: start.sh is for local and staging only"]
  App -->|"anything else"| X4["Exit: set APP_ENV"]
  ModeL --> Deps
  ModeS --> Deps
  Deps["pnpm install where node_modules is missing"] --> Ports["Kill anything listening on 8000, 8001 and 5173"]
  Ports --> Seed{"--seed?"}
  Seed -->|"yes"| RunSeed["cd server && pnpm run seed"]
  Seed -->|"no"| Start
  RunSeed -->|"fails"| X5["Exit: database not migrated?"]
  RunSeed -->|"ok"| Start
  Start["Start API and worker (tsx watch) and Vite in the chosen mode<br/>logs → .logs/server.log, .logs/worker.log, .logs/client.log"] --> Wait{"/api/health, :8001/health and :5173 return 200<br/>within 45 s?"}
  Wait -->|"no"| X6["Stop all three, point at the logs"]
  Wait -->|"yes"| Menu{"/api/stores lists a store?"}
  Menu -->|"no"| X7["Stop all three: database empty or unreachable, run --seed"]
  Menu -->|"yes"| Ready["Print URLs, test logins and APP_ENV, wait for Ctrl+C"]
```

## Production first-time setup

Run by the user, once.

1. Create a new project in the Supabase dashboard (a region near your users; save the database password).
2. Put its ref in `PRODUCTION_REF` in `server/scripts/db-push.sh`, and the deploy's two secrets in the `production`
   Environment ([How a release reaches production](#how-a-release-reaches-production)); the first release pushes
   every migration.
3. Its URL and publishable key go in `infra/terraform/envs/production/variables.tf` and its secret key in Secrets
   Manager; the host and the images take them from there ([infra/README.md](../infra/README.md)). The first deploy is
   [The first production release](#the-first-production-release).
4. Load the store and menu once, with the production values in the environment: `pnpm run seed --production`. It
   only works while production has no store, and creates no accounts. The plain `pnpm run seed` refuses to run
   against production.
5. Accounts: each person registers on the site, or you add them in the dashboard (Authentication → Add user, with
   auto-confirm). Then, in the SQL editor:
   - **Staff, a manager or an owner:** staff is a membership of a store, not a profile role (the `STAFF` profile role
     was removed in P2). Once a store has its owner or a manager, they invite the rest from the app
     ([Team invites and removals](PERMISSIONS.md#team-invites-and-removals)); for the first one, insert the membership
     yourself: `insert into public.store_memberships (user_id, store_id, role) select id, '<store id>', 'MANAGER' from public.profiles where email = '…';`
     (`'STAFF'` for staff). The profile stays `CUSTOMER` ([PERMISSIONS.md#store-roles](PERMISSIONS.md#store-roles)).
   - **An admin**, the site-wide operator (`/admin`: site settings, flags, brands; no powers at a café):
     `update public.profiles set role = 'ADMIN' where email = '…';` (1 row updated; 0 means no such account). It
     applies on their next request. They then open `/admin` **at once** to enrol their authenticator: the first
     factor is trusted on first use ([PERMISSIONS.md#admin-second-factor](PERMISSIONS.md#admin-second-factor)).
     Demoting is the same statement with `'CUSTOMER'`.
6. Required in the dashboard, in this order (Authentication → Hooks, then Sign In / Providers): create the
   **Before User Created** hook as the Postgres function `public.hook_before_user_created` (the migration creates it;
   Authentication → Hooks → Add hook → Postgres), and only then turn **Allow new users to sign up** on. The hook refuses
   every new user but Google's, so a direct sign-up with the publishable key (it ships in the bundle) cannot skip the
   API's checks on name, phone and password; `/auth/register` (the secret key, `auth.admin.createUser`) runs no hook and
   still works. Turning sign-up on before the hook exists opens it to everyone. Local Supabase has both set in
   `server/supabase/config.toml`. The `handle_new_user` trigger bounds the profile either way
   ([SCHEMA.md](SCHEMA.md#profile_name-and-profile_phone)).
7. Required in the dashboard (Authentication → URL Configuration): Site URL `https://khanha.in`, and
   `https://<host>/**` as a redirect URL for `khanha.in`, `staff.khanha.in` and `admin.khanha.in`. The app passes no
   `redirectTo`, so a link Supabase emails would go to the Site URL; a password reset and an email change send codes.
   Add `<origin>/auth/callback` for every origin a person signs in on (the customer, staff and admin hosts): Google returns to the host the sign-in began on ([Google sign-in](#google-sign-in)).
8. Recommended in the dashboard (Authentication → Sessions): set the same idle-session limit as local
   (see [Hosted session timeout](#hosted-session-timeout) below).
9. Required before anyone can reset a password: the project's mailer and templates ([Email](#email)).

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Developer
  participant Dash as Supabase dashboard
  participant GH as deploy-production
  participant Prod as Production project
  participant Host as API host
  participant Seed as pnpm run seed

  Dev->>Dash: create project (region, DB password)
  Dev->>Dev: PRODUCTION_REF in server/scripts/db-push.sh
  Dev->>Dev: SUPABASE_ACCESS_TOKEN, SUPABASE_DB_PASSWORD in the production Environment
  Dev->>Host: URL + publishable key in Terraform, secret key in Secrets Manager
  Dev->>GH: run the first release, approve it
  GH->>Prod: push every migration
  GH->>Host: deploy the release
  Dev->>Seed: pnpm run seed --production (production env vars)
  Seed->>Prod: store + menu only (refuses if a store exists)
  Dev->>Dash: Authentication → Add user for each staff/admin member (auto-confirm)
  Dev->>Dash: SQL editor: insert the first store_memberships row (owner or manager); they invite the rest
  Dev->>Dash: SQL editor: update public.profiles set role = 'ADMIN' where email = ... (then /admin to enrol MFA)
  Dev->>Dash: Authentication → Hooks: create Before User Created (hook_before_user_created), then turn on Allow new users to sign up (the API's /auth/register works either way)
  Dev->>Dash: Authentication → Sessions: set the inactivity timeout to 168h (7 days), matching local
```

## Staging deploys

Once `infra/terraform/envs/staging` is applied ([infra/README.md "Staging"](../infra/README.md#staging)),
`.github/workflows/deploy-staging.yml` deploys **every green push to `dev` that changes what staging runs**, with no
approval (P8, "Later: staging on AWS"; D5):

1. Its `ci` job, without credentials, first asks `scripts/ci/deploy-needed.sh` whether anything that reaches staging
   changed since the commit staging serves (its `/api/health`): `client/` and `server/` (migrations included, tests
   and Markdown not), `infra/host/`, the deploy scripts and this workflow. If nothing did (docs, tests, plans, other
   CI), the run ends there: no build, no deploy, no approval prompt. An unknown commit counts as changed, and a
   manual run (Actions → deploy-staging → Run workflow) always deploys. Otherwise it waits for that push's `ci-ok`.
2. Its `deploy` job (the `staging` Environment, one at a time, never cancelled) reads the **head of `dev`** and
   stops unless that commit's `ci-ok` is green, no dev infra run is unfinished (an apply waiting for your approval: that commit's own run deploys it once applied), and staging does not already run it (`/khanha/staging/release`).
   It then builds and pushes `dev-<sha7>` to `khanha/staging/web` and `khanha/staging/server` (a retry reuses an
   image already there), migrates the staging database with `scripts/ci/deploy-migrate.sh`, deploys with
   `scripts/ci/deploy-host.sh` (`DEPLOY_ENV=staging`, `DEPLOY_DOCUMENT=khanha-staging-deploy`), runs
   `deploy-smoke.sh` against `https://staging.khanha.in` and records the release. A failure after the deploy step
   puts the host back on the recorded release; the migration stays (fix forward). On the very first deploy no release
   is recorded yet, so nothing can be restored: the run fails and the failed candidate stays on the host, to be fixed
   forward by hand.
3. Its `browser` job checks out on a 360px phone as the seeded customer at a seeded store the staging journeys never pause,
   `brew-lane-north-gate` (`client/playwright.staging.config.ts`, `client/e2e-staging/`): with the fake provider it pays and lands on the placed order; with Razorpay (staging's
   provider since 24 December 2026) it stops once Razorpay's test-mode popup is open, so the keys and the CSP are
   proved but not the paid path (the manual test-mode runs and the adapter's contract suite cover that). A failure
   turns the run red without taking staging back: the public smoke already passed.

It starts on the push rather than on `workflow_run`, which always runs main's copy of a workflow: a pipeline change
reaches staging before production. The `staging` Environment holds `SUPABASE_ACCESS_TOKEN` and
`SUPABASE_DB_PASSWORD` for the **staging** project, `SMOKE_PASSWORD` (secrets), `SMOKE_EMAIL` and `AWS_ROLE_ARN`
(variables). `pnpm run db:push:staging` by hand is then only for a fix outside a deploy.

The per-release [staging journeys](TESTING.md#staging-journeys) use the same Environment: variables
`JOURNEY_STAFF_EMAIL`, `JOURNEY_MANAGER_EMAIL` (optionally `JOURNEY_STORE_SLUG`, and `JOURNEY_CUSTOMER_EMAIL` to replace
`SMOKE_EMAIL`), secrets `JOURNEY_STAFF_PASSWORD`, `JOURNEY_MANAGER_PASSWORD` (optionally `JOURNEY_CUSTOMER_PASSWORD`).
`release.yml`'s `prepare` starts them on `dev` once the release PR is open (not on a dry run); read their result on
that PR before merging it. The Environment's deployment branches stay `dev` only.

## Production releases

### How a release reaches production

`.github/workflows/deploy-production.yml` (P8 PR 07). A release is the release PR merged into `main`
([workflow.md §21](../.claude/rules/workflow.md)); its tags `client-v*` / `server-v*` start the workflow once the
release App pushes them. Until the App exists, start it by hand: Actions → deploy-production → Run workflow, `ref` =
the new tag.

1. **build** (no AWS): both images for arm64 at the release commit, tagged `<package version>-<sha7>`, smoke-tested
   with `scripts/ci/image-smoke.sh`. When both tags arrive for one commit, only the first tag's run goes on.
2. **approval**: the job `deploy` waits in the `production` Environment. Approving it also lets it push the
   release's migrations; nobody runs `db:push:production` by hand.
3. **deploy**: if `/khanha/production/release` already names these tags it stops. Otherwise it checks the two
   Supabase secrets (`scripts/ci/deploy-migrate.sh --check`, before anything changes), pushes the images that are not
   in ECR yet (tags are immutable; with provenance and an SBOM), pulls both tags back and runs the release's
   `scripts/ci/image-smoke.sh` on exactly those images (a push without the layer cache is a fresh build), and
   **migrates** ([Applying migrations](#applying-migrations): migrations before code, a rollback skips). Then it runs
   `scripts/ci/deploy-host.sh`: the SSM document `khanha-deploy` on the host, which returns to the parameter's
   release by itself if the new one never answers `/api/ready` or its reconciler's container never turns healthy (a
   fresh beat; the way back needs only `/api/ready`, since a release from before the hosted reconciler has none).
4. **smoke**: `scripts/ci/deploy-smoke.sh` through `PRODUCTION_URL` (an Environment or repository variable;
   `https://khanha.in` when unset): `/api/health` reports the commit, `/api/ready` is 200, `/` is uncached and the
   script it names is immutable, its runtime-env block names the production project (`PRODUCTION_REF`), and
   `/api/config` answers 304 to its own ETag. No orders. `perf.yml` runs the same script against compose.
5. **record or undo**: a passing smoke writes the tags to `/khanha/production/release`, last. Any failure once the
   deploy has started (the host never ready, the wait run out, the smoke, the record) runs the document again with
   no tags, which puts the parameter's release back, and fails the run. The database keeps the release's migrations
   (fix forward). On the very first release there is nothing to go back to: the run says so and the failed candidate
   stays until a fix is deployed.

**Setup (user, once):** add `SUPABASE_ACCESS_TOKEN` (an access token of an account that can manage the production
project, from the Supabase dashboard's Account → Access Tokens) and `SUPABASE_DB_PASSWORD` (the production database
password) as secrets of the `production` Environment (Settings → Environments → production → Environment secrets),
never as repository secrets: only the approved job may read them. Without them every deploy stops at its first step.

The scripts and settings always come from the workflow's own commit (`main`); the release commit is checked out
into `release/` only to build its images and run its own image smoke, so a rollback to an old tag still deploys
with today's steps. That smoke runs the images under the names of its day: `scripts/ci/smoke-aliases.sh` reads them
from the release's `image-smoke.sh` and tags `khanha-api:ci` and `khanha-web:ci` under them too, so a release older
than the rename still passes its own smoke.

### The first production release

1. **(user)** The production project exists, its values are in Terraform and Secrets Manager, the infra apply that
   carries them has run, and the two Supabase secrets are in the `production` Environment
   ([Production first-time setup](#production-first-time-setup)).
2. The release PR is merged into `main` and tagged.
3. Run deploy-production with the new tag and approve it. Its migrate step pushes every migration, in order (pgmq and
   pg_cron then show under the project's Integrations), before the host deploy.
4. **(user)** `pnpm run seed --production` for the first store, `pnpm run migrate:media --production`, and the
   accounts ([Production first-time setup](#production-first-time-setup), steps 4–8). On a database that already has
   rows on `/images/`, the migration and the photo move come before this release, not after it
   ([Release order for 12b](#moving-the-bundled-photos-to-media)).

### Keeping the free project awake

A free Supabase project is paused after seven days without activity. `.github/workflows/keep-alive.yml` asks
production's `/api/ready` every three days (it reads the database through the API), and can be run by hand from the
Actions tab. A failed run means production was not ready; GitHub emails whoever last edited the schedule. Delete the
workflow once production is on a paid plan or has daily traffic.

### Rolling back

Run deploy-production with `ref` = the earlier release's tag (`server-v…` or `client-v…`) and approve it. Its images
are already in ECR, so nothing is rebuilt into the registry; the host takes them, the smoke runs, and the parameter
then names that release. A migration is never rolled back: the migrate step finds the database ahead of the release
and skips, and the old release must still work on the newer schema (CLAUDE.md §2, migrations only add).

### Rehearsals

While the repository variable `PRODUCTION_DARK` is `true` (before launch), deploy-production also takes a commit or
branch on `dev`: the same flow and approval, images tagged with `dev`'s package versions and that commit. It
migrates too, since its code needs its schema; a migration is immutable once merged into `dev`, so the release that
later carries it finds it applied. Any other commit not on `main` is refused. The launch checklist (P9.5) sets `PRODUCTION_DARK` to `false` for good.

### Rehearsing the way back

On staging, which runs the same host scripts and undo as production (the user, 14 December 2026: P8's "The way back"
is rehearsed there, not on production). Actions → deploy-staging → Run workflow on `dev`, with `rehearse`:

- `api-fails`: the candidate's server image is this commit's with an entrypoint that exits at once, under its own tag
  (`rehearse-<run id>-api-fails`). The host never becomes ready and returns to the recorded release by itself; the run
  fails and "Put the last release back" runs the undo.
- `smoke-fails`: the real candidate, with a public smoke that waits for a commit no build reports; it runs out of time
  and the undo follows.

Either run ends red by design. Its last step, "The rehearsal's result", checks that `/khanha/staging/release` still
names the release from before the run, and the summary says so. A rehearsal never records a release, a push never
rehearses (`scripts/ci/workflows.test.mjs`), and it needs a recorded release to go back to. Afterwards
`https://staging.khanha.in/api/health` reports the recorded release's commit again.

### Alarms and the dashboard

`infra/terraform/modules/observability` (P8 PR 08), inside CloudWatch's free allowances (10 alarms, 10 custom
metrics, 3 dashboards, 5 GB of logs a month): all 10 alarms, 9 custom metrics in `KhaNha/production`, the dashboard
`khanha-production`, and the log groups and saved queries in [LOGGING.md](LOGGING.md#shipping-and-the-metrics-line).
Each alarm emails the `khanha-alerts` topic when it fires and again when it recovers. The bootstrap creates that topic
in ap-south-1 and in us-east-1 (CloudFront's and ACM's metrics live there), so the address stays in the user's
untracked `terraform.tfvars` ([infra/README.md](../infra/README.md#alarms)). No data is not a breach, except for
the queue age: a worker that stops reporting for ten minutes fires it.

**An alarm drill needs traffic.** A stopped API sends no metrics (no data, no breach), so on a quiet or dark site
only `…-cloudfront-5xx` can see it, and only through requests. While the API is stopped, request
`https://khanha.in/api/health` every few seconds (each answers 502); CloudFront's metrics arrive a few minutes late,
so the email comes about 6 to 10 minutes after the stop. Keep requesting after the restart for the recovery. The
P8 drill (14 December 2026): the API stopped about 01:18 IST, ALARM at 01:29, OK at 01:52 about a quarter of an hour
after `docker start`. Its ALARM email reached nobody, because both topics had lost their unconfirmed subscriptions
([infra/README.md "Alarms"](../infra/README.md#alarms)); the recovery, after re-subscribing, did.

| Alarm                        | Fires when                                                                      | Source                                            | First look                                                            |
| ---------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------- |
| `…-cloudfront-5xx`           | more than 5% of CloudFront's responses are 5xx over 5 minutes                   | CloudFront (us-east-1): sees the host or API down | the host status alarm; `docker compose ps` in a Session Manager shell |
| `…-api-5xx-rate`             | more than 2% of API requests answer 5xx over 5 minutes                          | the API's "Process metrics" line                  | the `errors-by-code` query                                            |
| `…-api-p95`                  | the API's p95 is above 1 s for 10 minutes                                       | the API's "Process metrics" line                  | the CPU credit balance; Supabase's status; the `slowest-routes` query |
| `…-dead-letter`              | a job is dead-lettered                                                          | the worker's "Job dead-lettered" line             | the `dead-letters` query, then [JOBS.md](JOBS.md#runbook)             |
| `…-reconciliation-exception` | the nightly reconciliation records an exception                                 | the reconciler's "Reconciliation exception" line  | `/admin` exceptions, then [PAYMENTS.md](PAYMENTS.md) "Runbook"        |
| `…-queue-age`                | a queued message is older than 5 minutes, or the worker has not reported for 10 | the worker's "Process metrics" line               | the worker container; [JOBS.md](JOBS.md#runbook)                      |
| `…-host-status`              | the host fails its status check for 2 minutes                                   | EC2                                               | auto-recovery acts on a failed system check; else replace the host    |
| `…-host-memory`              | the host's used memory is above 85% for 10 minutes                              | `infra/host/host-metrics.sh`, every 5 minutes     | `rssMb` in each process's "Process metrics" line; `docker stats`      |
| `…-cpu-credits`              | fewer than 30 CPU credits are left for 15 minutes                               | EC2                                               | standard credits throttle at 0: find the busy process, or `t4g.small` |
| `…-certificate-expiry`       | the domain's certificate expires within 21 days                                 | ACM (us-east-1)                                   | ACM's renewal status and the validation records in the zone           |

**Targets** (what the roadmap calls SLOs, measured by the alarms above): fewer than 2% of API requests answer 5xx,
and the API's p95 stays under 1 s, each over any 5-minute window. They are targets for a dark, single-host
production, not promises; P9 revisits them with real traffic.

**Seen firing (Closing P8):** stop `api` from a Session Manager shell (`sudo docker stop khanha-api-1`), open the
site so CloudFront sees 502s, wait for the `cloudfront-5xx` email, then
`sudo docker start khanha-api-1 && sudo docker restart khanha-web-1` (nginx resolves the API once, at its start) and
wait for the recovery email. By container name, not `docker compose`: the compose file needs
the release's tags in the environment, which only `apply-release.sh` sets.

## Google sign-in

P15 part 05. Once per hosted project (staging and production), by the user:

1. The **Before User Created** hook exists and **Allow new users to sign up** is on ([Production first-time setup](#production-first-time-setup), step 6). The hook comes first.
2. Google Cloud Console → **Google Auth Platform**, once for the Google project: the consent screen (app name `KhaNha`,
   audience **External**, then **Publish app** so any Google account can sign in; the basic scopes need no review).
   Branding: home page `https://khanha.in`, privacy `https://khanha.in/legal/privacy`, terms
   `https://khanha.in/legal/terms`, authorized domains `khanha.in` and each project's `<ref>.supabase.co` (bare
   `supabase.co` is refused: it is a public suffix). Until the brand is verified (Verification Center; it needs
   khanha.in proved in Search Console, the apex TXT record set in `modules/email`, `apex_txt` in `envs/production`),
   Google's page names `<ref>.supabase.co` instead of KhaNha; sign-in works either way. No logo until then: it adds
   a heavier review.
3. **Clients** → create a **Web application** client. Authorized redirect URI:
   `https://<ref>.supabase.co/auth/v1/callback` (the project's own ref); no JavaScript origins (the redirect flow).
4. Supabase → Authentication → Sign In / Providers → **Google**: enable it, paste the client ID and secret.
5. Authentication → URL Configuration → Redirect URLs: `<origin>/auth/callback` for each host (customer, staff, admin) of staging and of production; Google returns to the host the sign-in began on, whose storage holds the PKCE verifier.
6. Turn on the flag `google_sign_in` on `/admin` ([CONFIGURATION.md](CONFIGURATION.md#feature-flags)).
7. Only after SES sends in that environment ([Email](#email)) and a client that handles `VERIFICATION_REQUIRED` is live there, turn on `verify_email_to_order`.

Locally the provider is off (`[auth.external.google] enabled = false`): the CLI refuses to start with it on and no client
ID. To try it, set `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` for the Supabase
CLI (they are read by `config.toml` only, not by the API or the client, so they are not in `.env.example`), set
`enabled = true` and restart.

## Admin second factor

Admins sign in with a password and a TOTP code ([PERMISSIONS.md](PERMISSIONS.md#admin-second-factor)).

- **Dashboard step (a user step, per hosted project):** confirm TOTP is on in the production and staging dashboards under
  Authentication → Multi-factor (on by default). Locally `supabase/config.toml` has `[auth.mfa.totp]` `enroll_enabled = true`, `verify_enabled = true`.
- **First sign-in:** `/admin` shows a QR code and key; scan it with an authenticator app and enter the code. Do it
  right after the release that ships this: the first factor is trusted on first use
  ([PERMISSIONS.md](PERMISSIONS.md#admin-second-factor)).
- **Lost device:** delete the admin's factor in the dashboard (Authentication → Users → the user → MFA factors), or locally
  `delete from auth.mfa_factors where user_id = '…';`. The next `/admin` visit enrols again.
- **Local development:** the seeded admin is asked to set up an authenticator. `ADMIN_MFA_REQUIRED=false` in `server/.env`
  skips it (the API refuses that setting in production).

## Hosted session timeout

A sign-in lasts 7 days without use (`client/src/features/auth/sessionActivity.ts`, `server/supabase/config.toml`'s
`[auth.sessions] inactivity_timeout = "168h"` for the local stack — see
[PERMISSIONS.md#session-lifetime](PERMISSIONS.md#session-lifetime)). `config.toml` only configures the local Docker
stack. On a hosted project the same limit is **`inactivity_timeout`, a Pro-plan setting** (Authentication → Sessions),
not a config file. The project runs on Supabase Free ([ADR-011](adr/011-free-tiers.md)), so hosted staging and
production do not have it, and Supabase's refresh token does not expire on inactivity. The API enforces the limit
instead: `requireAuth` refuses a sign-in unused for `SESSION_IDLE_DAYS` and revokes it, so a copied refresh token
stops working on its next use, and refuses a signed-out or revoked sign-in whose access token has not expired
([PERMISSIONS.md](PERMISSIONS.md#session-lifetime)). It needs the
`session_activity` migration on the project; until it is pushed the check fails open and logs `error` "Session idle
check failed". `jwt_expiry` (the 1 h access token lifetime) is a project setting whose default already matches
`config.toml`'s `3600`.

## Email

Supabase Auth sends the account emails: a password reset, the code that verifies an email, an email change, and
notices after a password, email or sign-in method changes (P15). The texts are
`server/supabase/templates/*.html`, named in `config.toml`'s `[auth.email.template.*]` and
`[auth.email.notification.*]`; `scripts/ci/check-email-templates.test.mjs` checks each exists and carries its link
or code.

- **Local:** nothing leaves the machine. The stack keeps every email in its own inbox, `http://127.0.0.1:54324`
  (`supabase status` prints it). A changed template takes effect at the stack's next start.
- **Hosted (staging and production):** the mail goes out through **Amazon SES** from `khanha.in`. Supabase's own
  sender allows a few emails an hour and is never used for real people.

Once, by the user (production's identity serves both projects, since staging's hosts are under the same domain):

1. Approve the **apply-production** run that creates `modules/email` (`infra/README.md`): the SES identity for
   `khanha.in`, its three DKIM records, the `mail.khanha.in` MAIL FROM records and DMARC, all in the Route 53 zone.
   SES → Identities shows `khanha.in` as **Verified** within the hour.
2. SES → Account dashboard → **Request production access** (a new account can send only to addresses verified one by
   one). Transactional, account emails only, a few hundred a month. AWS answers within a day.
3. SES → **SMTP settings** (left menu, under Configuration; not Mail Manager) → the **SMTP credentials** card →
   **Create IAM credentials**: an IAM user whose password is shown once. It goes straight into the dashboards below
   and nowhere else; it is never committed and is not in Terraform's state.
4. In **each** Supabase project → Authentication → Emails → SMTP Settings: enable custom SMTP, host
   `terraform output smtp_host` (`email-smtp.ap-south-1.amazonaws.com`), port 587, the user and password from step 3,
   sender `no-reply@khanha.in`, sender name `KhaNha` (staging: `KhaNha (staging)`). A project set up before the
   rename (22 December 2026) still sends under the old name: change its sender name here, in both projects. Then
   Authentication → Rate Limits → **Rate limit for sending emails**: raise it from the built-in sender's 2 an hour to
   about 100 an hour (the field appears only once custom SMTP is on).
5. In each project → Authentication → Emails → Templates: for Reset password, Magic link and Change email address (it now shows a 6-digit code for both addresses),
   paste the subject and the body from `config.toml` and its file; under Security notifications, turn on Password
   changed, Email address changed, Phone number changed and Identity linked with theirs. A template changed later is
   pasted again. Under Authentication → **Sign In / Providers** → Email (not the Emails page), set Email OTP
   Expiration to 600 seconds (`[auth.email]
otp_expiry`): code checks are limited per address, not per account, so an hour-long code can be guessed from
   enough addresses (security scan F11).
6. Check: "Forgot password?" on the site (P15 PR 02) delivers to an inbox, not to spam, and the mail's headers say
   `dkim=pass`, `spf=pass` and `dmarc=pass`.

SES is the domain's only sender, so the apex's SPF allows only SES (`v=spf1 include:amazonses.com -all`; the apex's
TXT record set lives in `modules/email`, with Google's site-verification proof passed in as `apex_txt`) and DMARC is
`p=quarantine` (security scan F14). DMARC sends no reports yet: the domain has no mailbox. Add `rua=mailto:<address>`
once a report address exists (one whose domain authorises reports for `khanha.in`, such as a DMARC report service),
and move to `p=reject` after clean reports. Rolling this change back: the apex set moved from `envs/production`'s `aws_route53_record.apex_txt` into `module.email` (a `moved` block); a revert must carry the reverse `moved` block, and its plan must show the set updated in place, never destroyed and created (that would drop Google's site-verification proof for a moment).

## Containers

Two images, built from `server/Dockerfile` and `client/Dockerfile`. One image of each serves every environment:
the web image takes its Supabase values at start, not at build.

```bash
docker build -t khanha-api --build-arg GIT_COMMIT=$(git rev-parse --short HEAD) server
docker build -t khanha-web --build-arg GIT_COMMIT=$(git rev-parse --short HEAD) client
```

| Image        | Base                                                                                                       | Runs                                       | Port   | Health check                 | Size budget |
| ------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------ | ---------------------------- | ----------- |
| `khanha-api` | `alpine:3.24` + the `node` binary from `node:24.24-alpine3.24` (deps → build → prod-deps → runtime stages) | `node dist/src/server.js` as `node`, PID 1 | `8000` | `GET /api/health` on `$PORT` | 300 MB      |
| `khanha-web` | `nginxinc/nginx-unprivileged:1.31-alpine-slim` (mainline, uid 101)                                         | nginx serving `dist/` and proxying `/api/` | `8080` | `GET /healthz`               | 50 MB       |

- **Both** run `apk upgrade` in their final stage: an upstream image can lag Alpine's security releases by weeks
  (`nginx-unprivileged:1.31-alpine-slim` shipped 3 fixable CVEs the upgrade removes; the full `-alpine` image shipped
  52), and `security.yml` fails on any fixable CVE left in an image. The upgrade replaces only the outdated packages
  (under 2 MB). Both run as a non-root user named in the Dockerfile. The `images` CI job holds the sizes to the budgets
  above.
- **`khanha-api`** installs with `pnpm install --frozen-lockfile --ignore-scripts` (corepack fetches the pinned pnpm; no install script runs, and the runtime stage has no package manager), keeps `dist/scripts` and `scripts/seed-photos`
  (the seed's photos, 752 KB) so staging can be seeded with `node dist/scripts/seed.js` (it refuses
  `APP_ENV=production`), and sets `NODE_ENV=production` and
  `GIT_COMMIT` from the build arg. Its runtime is plain Alpine with `libstdc++` and the `node` binary copied from the
  Node image, so npm, npx, corepack, pnpm and yarn never ship (260 MB instead of 309 MB, and their advisories with them);
  every `node:24.24-alpine3.24` and `alpine:3.24` in the Dockerfile must name the same Alpine release. Its environment is
  the [server table above](#server-environment-variables).
- **`khanha-web`** builds with `pnpm run build:container` (`vite build --mode container`, placeholders from the committed
  `client/.env.container`; `vite.config.ts` skips its required-env check in that mode). At start the image's
  entrypoint renders `nginx/default.conf.template` and `nginx/security.conf.template` (substituting only variables
  that are set, so nginx's `$uri` survives), then `nginx/runtime-env.sh` writes the runtime values into a copy of
  `index.html`.

### Web image runtime environment

| Variable                                    | Required | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API_UPSTREAM`                              | yes      | where `/api/` is proxied, e.g. `http://api:8000`; **no trailing slash** (nginx would strip `/api`)                                                                                                                                                                                                                                                                                                                             |
| `SUPABASE_URL`                              | yes      | the project the browser signs in to (browser-side URL); also the CSP's `connect-src`                                                                                                                                                                                                                                                                                                                                           |
| `SUPABASE_PUBLISHABLE_KEY`                  | yes      | that project's publishable key                                                                                                                                                                                                                                                                                                                                                                                                 |
| `MEDIA_UPSTREAM`                            | yes      | where `/media/stores/` is proxied with its path kept: the API (local storage) or the bucket server, e.g. `http://media:9000` for the bucket named `media`; on AWS CloudFront answers `/media` first                                                                                                                                                                                                                            |
| `MEDIA_UPLOAD_ORIGIN`                       | no       | the bucket origin the browser posts uploads to; added to the CSP's `connect-src` (`img-src` stays `'self' data: blob:`); `build.sh`/`run.sh` pass the API env file's value (else its `MEDIA_S3_ENDPOINT` origin), and a direct `docker compose up` with uploads to RustFS or a bucket needs it exported, or the enforcing CSP blocks them                                                                                      |
| `PAYMENT_SDK_ORIGINS`                       | no       | a payment provider's browser SDK origins, space separated, added to the CSP's `script-src`, `connect-src` and `frame-src`; empty by default. Set only where that provider runs: `https://sdk.cashfree.com https://sandbox.cashfree.com` on staging during the Cashfree spike ([PAYMENTS.md](PAYMENTS.md#cashfree-the-sandbox-spike)), or Razorpay's during its spike ([PAYMENTS.md](PAYMENTS.md#razorpay-the-test-mode-spike)) |
| `LOG_LEVEL`                                 | no       | the browser console level (as `VITE_LOG_LEVEL`)                                                                                                                                                                                                                                                                                                                                                                                |
| `REQUEST_TIMEOUT_MS`                        | no       | the client's request timeout (default 15000)                                                                                                                                                                                                                                                                                                                                                                                   |
| `CUSTOMER_HOST`, `STAFF_HOST`, `ADMIN_HOST` | no       | the three hosts (as `VITE_CUSTOMER_HOST` …); production's come from Parameter Store, set by Terraform                                                                                                                                                                                                                                                                                                                          |

`runtime-env.sh` refuses to start when a required value is empty or any value contains a quote, backslash, `<` or control character (a tab, a line break). It
writes the values as JSON into `index.html`'s `<script type="application/json" id="runtime-env">` block (a data block,
not a script, so the CSP allows it) in a copy at `/tmp/runtime-env/index.html`, plus its `.gz` for `gzip_static` (uid 101
cannot write the html directory), and refuses to start when the page has no such block. nginx serves that copy for
every page, so a visit needs no second request for its settings (one round trip on Slow 4G, the 22 December 2026
audit). `lib/runtimeEnv.ts` reads each value as runtime first, then the build's `VITE_` value (development's `{}`).

### The three hosts

Production serves one build on three hosts (P8 PR 05b): `khanha.in` for customers, `staff.khanha.in` for the order
board, Manage (both under `/staff`) and `/join`, and `admin.khanha.in` for `/admin`. Each host is its own browser origin, so **each
keeps its own sign-in**: a member who also orders signs in on both, and the admin session is never readable from the
other two. Signing out on one host leaves the other two signed in (accepted: a shared cookie on `.khanha.in` would
expose the admin session to a script bug on any host). `lib/hosts.ts` picks the section from `location.host`:

- a path of another section moves to its host with its query and fragment (old links, bookmarks and invite links
  still land); `/` on `staff.` opens `/staff`, on `admin.` `/admin`; `/login`, `/register` and `/profile` work on
  every host;
- after signing in, a person lands in this host's section, not on another host they have not signed in to;
- links between sections (the profile's "Staff dashboard", "Admin dashboard") are full URLs to the other host.

Terraform sets `CLIENT_ORIGIN` to the three `https` origins and `CUSTOMER_HOST`, `STAFF_HOST` and `ADMIN_HOST` to the
names, which the web image writes into each page's runtime-env block; the media bucket's CORS allows the same three. With the
host settings unset (local, CI, the staging build) every section stays on one origin with paths. Supabase Auth's
redirect URLs must list the three hosts, and its Site URL be the customer host, which every emailed link goes to (a
user step in the dashboard).

### Web image headers

| Path                      | `Cache-Control`                            | Why                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/assets/*`               | `public, max-age=31536000, immutable`      | Vite hashes these names; a changed file is a new URL. On success only: a 404 carries no header, so CloudFront keeps a missing chunk for its default error caching (10 s), never a year (scan F10) |
| `/index.html`, SPA routes | `no-cache`                                 | a deploy or a config change must reach a returning visitor at once                                                                                                                                |
| `/boot.js`                | `max-age=0, stale-while-revalidate=604800` | the copy a returning phone has runs at once, the new one is fetched for the next visit: no round trip before the app starts                                                                       |
| `/api/*`                  | the API's own `no-cache`                   | stock, menu and orders are always revalidated ([API.md](API.md#caching))                                                                                                                          |

Every location also sends `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
strict-origin-when-cross-origin`, `Permissions-Policy: camera=(self)`, `Strict-Transport-Security: max-age=86400`
(one day, so a wrong TLS setup is recoverable; raise it to a year once TLS has fronted staging for a while; browsers
ignore it over plain http) and an enforcing **`Content-Security-Policy`**: `default-src 'self';
script-src 'self' ${PAYMENT_SDK_ORIGINS}; style-src 'self' 'unsafe-inline'; font-src 'self' data:;
img-src 'self' data: blob:; connect-src 'self' ${SUPABASE_URL} ${MEDIA_UPLOAD_ORIGIN} ${PAYMENT_SDK_ORIGINS}; frame-src 'self' ${PAYMENT_SDK_ORIGINS}; frame-ancestors 'none'; base-uri 'self'`. The snippet is
included in each location because an `add_header` inside a location drops every inherited one. The policy was Report-Only
until P8 closed; it became enforcing after a sweep of every public page on all three hosts of staging and production found
no violation and the hosted `connect-src` matched the Supabase project and the bucket's regional endpoint (14 December 2026).
The staging browser smoke (`client/e2e-staging/order.spec.ts`) fails on any violation, and `scripts/ci/image-smoke.sh` on a
Report-Only header. A new host the client loads from goes into the template in the same PR (`scripts/ci/csp-sources.test.mjs`). The image build pre-compresses the built JS, CSS, HTML, SVG and JSON at gzip level 9 (`gzip_static on` serves the
`.gz` twins); everything else, such as the API's JSON, is compressed on the fly at level 6.
`/manifest.webmanifest` is served as `application/manifest+json` (nginx's MIME table would say octet-stream;
the `images` CI job checks it). Request bodies are capped at 100 kB (`client_max_body_size`, the API's own limit) with the API's JSON 413 envelope,
and a client silent mid-body for 15 s is dropped (`client_body_timeout`); nginx buffers bodies before proxying, so a
slow upload never holds an API connection. `/api/` is proxied with HTTP/1.1, `X-Forwarded-For`,
`X-Forwarded-Proto` and a 30 s read timeout; the upstream gets its own host name, never the browser's `Host` (the API
builds nothing from it). The API
sends its own hardening headers on every response (`server/src/middleware/securityHeaders.ts`,
[API.md](API.md#headers-and-limits)), so it is safe when reached directly too; the `images` CI job checks both
images for `X-Frame-Options` and `nosniff`.

### Signed-in requests from a container (`SUPABASE_JWKS_URL`)

Found while testing the images against the local stack: with the API at
`SUPABASE_URL=http://host.docker.internal:54321`, every signed-in request failed with a 500 whose log says `A JWT
was provided but no JWKS is configured`, while public routes worked. `@supabase/server` derives the token signing
keys' URL (`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`) only from an `https` or `localhost` URL, and
`host.docker.internal` is neither, so it had no keys to verify against. The API does not check the token's issuer.

The fix is `SUPABASE_JWKS_URL`: when set, `utils/supabase.ts` passes it to `@supabase/server` as an explicit `jwks`,
which skips the derivation. `compose.yaml` sets it to
`http://host.docker.internal:54321/auth/v1/.well-known/jwks.json`. Hosted projects need nothing: their URL is
`https`. (Host networking with `SUPABASE_URL=http://127.0.0.1:54321` also works on Linux, but not on Docker
Desktop, where "host" is Docker's VM.)

### Local compose

`compose.yaml` at the root runs both images against the Supabase stack on the host (Supabase itself stays on the host):

```bash
cd server && pnpm run db:start && pnpm run seed && cd ..
export SUPABASE_PUBLISHABLE_KEY=$(grep VITE_SUPABASE_PUBLISHABLE_KEY client/.env.development | cut -d= -f2)
GIT_COMMIT=$(git rev-parse --short HEAD) docker compose up --build web api worker reconciler   # http://localhost:8080
docker compose ps                                                                        # all four (healthy)
```

| Service      | Image     | Port   | Environment (on top of `server/.env` for `api`)                                                                                                                                                    |
| ------------ | --------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api`        | `server/` | –      | `SUPABASE_URL=http://host.docker.internal:54321`, `SUPABASE_JWKS_URL` ([why](#signed-in-requests-from-a-container-supabase_jwks_url)), `CLIENT_ORIGIN=http://localhost:8080`, `TRUST_PROXY_HOPS=1` |
| `worker`     | `server/` | –      | the `api` image with `command: node dist/src/worker.js` and the same environment; its own healthcheck on `GET /health` (`$WORKER_HEALTH_PORT`, default 8001) replaces the image's API one          |
| `reconciler` | `server/` | –      | the `api` image with `command: node dist/src/reconciler.js` and the same environment; its own healthcheck on `GET /health` (`$RECONCILER_HEALTH_PORT`, default 8002)                               |
| `web`        | `client/` | `8080` | `API_UPSTREAM=http://api:8000`, `SUPABASE_URL=http://127.0.0.1:54321` (the browser's view), `SUPABASE_PUBLISHABLE_KEY` from your shell                                                             |

`web` waits for `api` to be healthy (`depends_on: condition: service_healthy`), because nginx resolves the upstream
when it starts. The web container refuses to start without `SUPABASE_PUBLISHABLE_KEY`. Seed through the image with
`docker compose run --rm api node dist/scripts/seed.js`. The worker ([JOBS.md](JOBS.md#the-worker-process)) runs wherever the API runs; more than one replica is safe. The reconciler ([JOBS.md](JOBS.md#the-reconciler)) is a third container of the same image; two at once are safe too (pgmq hands each message to one reader). On the AWS host `infra/host/compose.prod.yml` runs it with the smallest limit (160 MB, a 112 MB heap; it is idle but for a sweep every ten minutes): staging gets it first, from `dev`, and production at the next release, after staging's host memory (the host-metrics timer) has been checked with it running. Its log group must exist before its container can start: apply the staging and production Terraform roots before that deploy. `media` is RustFS ([Media storage](#media-storage)).

### Media storage

Photos (P3.3, ADR-006) live in the `s3` store everywhere but a developer's machine, where `MEDIA_STORAGE=local` (the
default when `APP_ENV=local`, so `start.sh` and `run.sh` need no Docker for it) keeps them in `MEDIA_LOCAL_DIR`.
The browser never sends a photo through the API in `s3` mode: `POST …/media/uploads` answers a presigned form for
the bucket that pins the key, the content type and the exact declared size for five minutes, so the bucket refuses
anything else; `complete` then checks the object's size and its first bytes (the form cannot pin the content), and
removes an object that fails. The form also tags the upload `stage=original` (a form without the tag is refused): on
AWS the bucket's lifecycle rule expires such an object after a day, the backstop for an original that no job processed
or swept (variants are written untagged). The bucket is private: in compose's bucket mode photos do not display until
P3 PR 10 serves the variants. The API's role needs `s3:GetObject`, `s3:PutObject`, `s3:PutObjectTagging` (the tagged
form), `s3:DeleteObject` and `s3:ListBucket`: without `ListBucket` a missing key answers 403, which the API reports
as 503 rather than "not uploaded yet".

**Private photos** (a complaint's, P7-B PR 07b; a customer's chat photos, P16 PR 06; the café's, PR 07) share the bucket under `private/`. CloudFront's bucket policy reads `stores/*` only,
its function answers 404 for `/media/private/`, and nginx and the API's local route mount `/media/stores/` only; the API reads the
bytes with its own role and hands them out after its own check. **Order:** the infrastructure comes first, or a private photo could be fetched by someone who knows its key (two random
ids). On production, run `infra.yml` before the release that carries PR 07b. On staging both run on the merge (the infra apply once you approve it in `staging-infra`), and
the deploy waits for **apply-staging**. The check:
a menu photo still loads, and `https://<host>/media/<a private photo's full key>` is 404. A deleted private photo's old version expires
after a day (the others' after 30); that is when S3 may remove it, not a deadline.
With `MEDIA_STORAGE=local` behind compose's nginx, an upload over its 100 kB body limit is refused (413), a store's photo included:
use `start.sh` or the bucket mode for larger ones.

Locally the S3-compatible server is **RustFS** (MinIO stopped publishing images), compose's `media` service, which the
server tests also use (CI starts the same image; locally the S3 cases skip when it is not running):

```bash
docker compose up -d media                         # RustFS on :9000, keys rustfsadmin / rustfsadmin
cd server && MEDIA_BUCKET=media MEDIA_S3_ENDPOINT=http://127.0.0.1:9000 \
  AWS_ACCESS_KEY_ID=rustfsadmin AWS_SECRET_ACCESS_KEY=rustfsadmin pnpm run media:bucket http://localhost:8080
# the bucket, and CORS for CLIENT_ORIGIN plus each origin given (here compose's web app)
```

To run the API against it, put `MEDIA_STORAGE=s3` and the same four values in `server/.env`. `media:bucket` refuses
production: on AWS the bucket, its CORS rule and CloudFront in front of `/media` are Terraform's (P8).

### build.sh and run.sh

The same compose file, one command per step, for the local stack (`dev`) or the staging project (`staging`):

```bash
./build.sh dev|staging            # builds khanha-api:<env> and khanha-web:<env> (GIT_COMMIT = short sha, -dirty if uncommitted)
./run.sh dev|staging              # api + worker + web, waits until all three are healthy
./run.sh dev|staging down|logs|ps|seed
```

|          | `dev`                                         | `staging`                                             |
| -------- | --------------------------------------------- | ----------------------------------------------------- |
| API env  | `server/.env` (`APP_ENV=local`)               | `server/.env.staging` (`APP_ENV=staging`, gitignored) |
| Web env  | `client/.env.development`                     | `client/.env.staging`                                 |
| Supabase | the host stack (`run.sh` starts it if needed) | the staging project; apply migrations first           |
| URL      | http://localhost:8080                         | http://localhost:8081                                 |

`scripts/docker-env.sh` (sourced by both) refuses a missing env file, a wrong `APP_ENV`, any `REPLACE_…` placeholder
left in the API env file, and a staging API and web pointed at different projects. Each environment is its own compose
project (`khanha-dev`, `khanha-staging`) with its own network, so both can run at once. It sets the variables `compose.yaml`
reads (`KHANHA_ENV`, `API_ENV_FILE`, `API_SUPABASE_URL`, `API_SUPABASE_JWKS_URL`, `BROWSER_SUPABASE_URL`, `WEB_PORT`,
`SUPABASE_PUBLISHABLE_KEY`); unset, they default to the local stack above. `run.sh staging seed` asks before it
wipes the staging orders. Production is not a target: its images run on the production host.

### Running the images by hand

```bash
docker run --rm -p 8000:8000 --env-file server/.env --add-host host.docker.internal:host-gateway \
  -e SUPABASE_URL=http://host.docker.internal:54321 \
  -e SUPABASE_JWKS_URL=http://host.docker.internal:54321/auth/v1/.well-known/jwks.json khanha-api
docker run --rm -p 8080:8080 -e API_UPSTREAM=http://host.docker.internal:8000 --add-host host.docker.internal:host-gateway \
  -e SUPABASE_URL=http://127.0.0.1:54321 -e SUPABASE_PUBLISHABLE_KEY=<local publishable key> khanha-web
curl -i localhost:8080/   # no-cache, the runtime values in its runtime-env block; /assets/* immutable; /menu serves it too
```

`server/.env` works as a `--env-file` because its values are unquoted (Docker passes quotes through literally). The
image logs JSON lines even with `APP_ENV=local`: `NODE_ENV=production` turns pino-pretty (a dev dependency) off.

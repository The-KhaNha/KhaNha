# Infrastructure

Production and staging on AWS, as code. The decisions behind it are [ADR-007](../docs/adr/007-pilot-on-ec2-compose.md),
[ADR-011](../docs/adr/011-free-tiers.md) and P8 (built and closed: [ROADMAP.md, P8](../plans/ROADMAP.md)); where the app runs today
is [DEPLOYMENT.md "Hosted environments"](../docs/DEPLOYMENT.md#hosted-environments).

```text
terraform/
  bootstrap/          run once by the user: state bucket, GitHub OIDC, the five roles, the $35 budget, the alarm topics
  envs/production/    production's root: the modules with production's names
  envs/staging/       staging's root: the same modules with staging's names, in production's zone, logs but no alarms
  modules/
    network/          VPC, two public subnets, no NAT; free S3 endpoint; the host's security group
    ecr/              khanha/web and khanha/server: immutable tags, scan on push, newest 10 kept
    iam/              the host's instance role, scoped to its own parameters, secret, logs, metrics and media bucket
    secrets/          the host's settings in Parameter Store, and the container of its one secret
    compute/          the host (t4g.micro, standard credits), its first boot, the deploy document
    media/            the media bucket: private, versioned, CORS for the upload form, lifecycle rules
    cdn/              CloudFront (VPC origin to the host, the bucket at /media/*), the zone (or an existing one), the certificate
    observability/    log groups, metric filters, 10 alarms, the dashboard, saved log queries
    email/            SES for khanha.in (production's root only): DKIM, MAIL FROM, the apex's TXT set (SPF) and DMARC records; Supabase Auth's mailer
host/                 what the deploy document writes to the host and runs
  compose.prod.yml    web, api, worker, reconciler from ECR, with memory limits (scripts/ci/compose-parity.test.mjs)
  render-env.sh       parameters and the secret -> env files on tmpfs, root only
  apply-release.sh    candidate tags, else the release parameter's; back to the parameter's if not ready
  fence-jobs.sh       clears process_heartbeats around each start, so gated database jobs wait for the new processes
  host-metrics.sh     the host's used memory and swap -> CloudWatch, every 5 minutes (khanha-host-metrics@.timer)
```

**Only CloudFront reaches the host.** No SSH, ever (Session Manager replaces it). The host is a CloudFront VPC
origin: its one inbound rule admits port 80 from `CloudFront-VPCOrigins-Service-SG`, the group AWS creates for the
VPC origin's interfaces, so no other distribution and nothing on the internet can reach it.

**Module tests.** A module with a `tests/` folder has `terraform test` against a mocked provider, run by `ci.yml`'s
`infra` job; `cd terraform/modules/<name> && terraform init -backend=false && terraform test` locally. `iam`'s
asserts no data-reading grant is on `*`, that metrics go only to the environment's namespace, and that a staging
role names nothing of production's.

**Who runs what.** The bootstrap is the one thing applied by hand, by the user, with their own administrator
credentials. Everything else is applied by `.github/workflows/infra.yml` through the roles the bootstrap creates, and
only after the user approves the run in GitHub. No agent holds AWS credentials.

## What it costs

About $11.50 a month planned for production (Mumbai prices, 15 November 2026), about $20 if no free allowance applied,
and about $11 more for staging, with a ceiling of $35 (the user, 11 November 2026: $140 of credits over at least four
months, [ADR-011](../docs/adr/011-free-tiers.md#aws-paid-from-credits-from-p8)). Each PR that adds something to AWS
states its monthly cost.

| What                                                                  | About, per month | Note                                                                                               |
| --------------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| One `t4g.micro` host (2 vCPU, 1 GB), standard CPU credits             | $4.10            | $0.0056 an hour, AWS's Mumbai price list read on 15 November 2026                                  |
| Its public address and its 16 GB disk                                 | $5.10            | $3.65 for the public IPv4 address, $1.46 for 16 GB of gp3 (Mumbai, 15 November 2026)               |
| One secret in Secrets Manager                                         | $0.40            |                                                                                                    |
| Images (ECR), buckets (S3), the CDN (CloudFront), parameters, deploys | under $1         | CloudFront's and S3's standing free allowances cover pilot traffic; ECR keeps the newest 10 images |
| Logs, metrics, alarms                                                 | $0 to $1         | inside CloudWatch's free allowances: about ten alarms and ten metrics                              |
| A DNS zone                                                            | $0.50            | `khanha.in` is registered outside AWS (not payable from credits); only its DNS zone is here        |
| Encryption keys                                                       | $0               | AWS-managed keys only; a customer-managed KMS key would add $1 a month each                        |
| **Production, as planned**                                            | **about $11**    | read against Mumbai's prices on 15 November 2026; the credits expire before they run out           |
| With the staging on AWS (brought forward, 17 November 2026)           | about $22        | still under $35                                                                                    |

Not in the table: **18% GST** on whatever is billed after credits, if the billing address is Indian; and CloudFront
past its free 1 TB and 10 million requests a month, at $0.109 a GB from India (pilot traffic stays far below).

**It fits with wide room, on these conditions:**

- one host and no load balancer (a load balancer is about $16 to $22 a month plus its addresses: more than the
  whole of today's estimate);
- the host in **standard** CPU-credit mode. T4g hosts default to "unlimited", which bills $0.04 per vCPU-hour for
  sustained bursts; standard mode slows down instead of charging;
- alarms and metrics kept to what CloudWatch gives free.

**Reading the bill.** Billing and Cost Management → **Bills** for the month so far, **Credits** for what is left
(about $130, expiring 18 February 2027). The budget `khanha-monthly` counts costs **before** credits on purpose:
with credits included the month nets to about $0 and the alert would never fire. So an email at 50% means about $17.50
of real usage this month, even while credits pay for it.

A scheduled run of `infra.yml` plans both roots every Monday and fails when the applied infrastructure differs from
its branch (`main` for production, `dev` for staging), which catches a change made in the console or an apply that never ran; undo the console change or apply the
pending one.

### When there is funding to scale

The user's stated path (11 November 2026): larger instances, more replicas, possibly EKS and other services. In
the order ADR-007 gives, each step priced and put to the user first:

1. **A larger host** (`t4g.small`, then `t4g.medium`): one variable.
2. **A load balancer and a second host**: `modules/compute` becomes an Auto Scaling group behind a new
   `modules/alb`; deploys roll one host at a time and stop being outages; CloudFront's origin becomes the load
   balancer, over HTTPS. About $30 to $40 a month more.
3. **A second AWS account**, so staging and production stop sharing one, and the WAF (P9.3).
4. **A third API instance** needs the shared rate-limit store first
   ([ADR-009](../docs/adr/009-rate-limiting-token-buckets.md)).
5. **EKS**, only through ADR-007's gate (P10.1).

## 1. Bootstrap (once, by the user)

Needs: Terraform 1.11 or newer, the AWS CLI v2 signed in to the account that holds the credits with administrator
rights (`aws sts get-caller-identity` shows the right account).

Before `terraform apply`, check the credits in the console (Billing and Cost Management → Credits, then each credit's
applicable products). They must cover EC2, public IPv4 addresses (VPC), ECR, S3, CloudFront, CloudWatch, Secrets
Manager and Route 53. If one is not covered, stop and say so before applying.

```bash
cd infra/terraform/bootstrap
cp terraform.tfvars.example terraform.tfvars   # untracked; put the alert address in it
terraform init
terraform plan                                  # the state bucket and its settings, OIDC, the five roles, the alarm topics, the budget
terraform apply
terraform output                                # the values for step 2
```

The bootstrap keeps its own state in a local `terraform.tfstate` (untracked). Keep a copy in the bucket it just
made, so it is not lost with the laptop:

```bash
aws s3 cp terraform.tfstate "s3://$(terraform output -raw state_bucket)/bootstrap/terraform.tfstate"
```

**When the bootstrap changes** (a PR edits `bootstrap/`), re-apply it the same way from that directory once the PR is
merged: `terraform plan` should show only the change the PR describes (for example the deploy role's policy updated
in place), then `terraform apply` and copy the state to the bucket again. CI never applies it.

**Verify the budget's address.** A new address receives no budget alerts until it is verified. Open Billing and Cost
Management → Budgets → `khanha-monthly` and read its email recipient's status:

- **Active (legacy)**: what this bootstrap's recipient shows (seen 19 November 2026), although the Alerts panel also
  reads "0/1 email verified". AWS documents it as still receiving notifications; no verification is offered, and
  nothing needs doing.
- **Inactive**: no email was sent. Choose **Send Notification**.
- **Pending**: a verification email went out from an `@aws.com` sender; check spam, or choose **Resend
  verification**.
- **Active**: done. Open the email's link while signed in to this account to get here.

Nothing to change in Terraform: the recipient list stays the same.

The roles trust this repository's **immutable OIDC subject** (`owner@id/name@id`, the `github_repository` variable),
not `owner/name`: a workflow failing with "Not authorized to perform sts:AssumeRoleWithWebIdentity" means the two
disagree. `gh api repos/The-KhaNha/KhaNha/actions/oidc/customization/sub` shows the prefix GitHub sends.

## 2. Connect GitHub (once, by the user)

In GitHub → Settings → **Environments**, create:

| Environment        | Protection                                                                                                                                       | Variable `AWS_ROLE_ARN`                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `infra-plan`       | none (it plans pull requests; its role is read-only)                                                                                             | `terraform output` → `role_arns.infra-plan` |
| `production-infra` | required reviewer: you; deployment branches: `main` only                                                                                         | `role_arns.production-infra`                |
| `production`       | required reviewer: you; deployment branches and tags: `main`, `client-v*`, `server-v*` (used from PR 07 on)                                      | `role_arns.production`                      |
| `staging-infra`    | required reviewer: you (its role is admin on the account production shares; security scan F1, 27 December 2026); deployment branches: `dev` only | `role_arns.staging-infra`                   |
| `staging`          | none (it deploys every green `dev` push that changes what staging runs, deploy-staging.yml); deployment branches: `dev` only                     | `role_arns.staging`                         |

Then the repository variables (Settings → Secrets and variables → Actions → **Variables**), or with `gh`:

```bash
gh variable set TF_STATE_BUCKET --body "$(terraform output -raw state_bucket)"
gh variable set AWS_ACCOUNT_ID --body "$(terraform output -raw account_id)"
gh variable set PRODUCTION_DARK --body true
for env in infra-plan production-infra production staging-infra staging; do
  gh variable set AWS_ROLE_ARN --env "$env" --body "$(terraform output -json role_arns | jq -r --arg e "$env" '.[$e]')"
done
```

None of these values is secret; they are variables, not secrets, so they show in logs and nothing has to be masked.

The one exception is the deploy's migrate step, which needs two **secrets** in the `production` Environment (never
repository secrets, so only the approved deploy job reads them; [DEPLOYMENT.md "Applying migrations"](../docs/DEPLOYMENT.md#applying-migrations)).
`gh secret set` asks for each value, so it never lands in the shell history:

```bash
gh secret set SUPABASE_ACCESS_TOKEN --env production   # an access token that can manage the production project
gh secret set SUPABASE_DB_PASSWORD --env production    # the production database password
```

Releases are opened and tagged by a GitHub App (release.yml), because a tag pushed with the workflow's own
`GITHUB_TOKEN` starts no workflow, so `deploy-production.yml` would never run. Create an App with **Contents** and
**Pull requests** read and write, install it on this repository only, and set two repository secrets:
`RELEASE_APP_ID` (its client id) and `RELEASE_APP_PRIVATE_KEY` (a private key it generates). Without them, release.yml
prints the compare link to open the release PR by hand, and each release is deployed by Actions → deploy-production →
Run workflow with its tag.

## 3. Plan and apply (every change)

1. A pull request that touches `infra/terraform/**` runs `infra.yml`'s **plan**; the plan is in the run's summary.
   `ci.yml`'s `infra` job also checks `terraform fmt` and `validate` for every root, without AWS. Only pull requests
   from branches of this repository are planned. A fork's pull request skips the plan, because its code would run with
   the account's read access; a maintainer re-opens it from a branch here to see a plan.
2. It merges into `dev`, and `infra.yml`'s **apply-staging** job waits for you (the `staging-infra` Environment, limited
   to `dev`); read the staging plan in the run's summary, then approve. The approval matters: the staging apply role
   holds `AdministratorAccess` on the one AWS account that production shares, so a change merged into `dev` could
   otherwise reach production's resources unreviewed (security scan F1, 27 December 2026; scoping that role is
   `plans/TODO.md`). `deploy-staging.yml` waits up to 4 hours for that apply before it touches the host, so a release
   that needs what it makes (a log group) never starts first. Staging is where
   a change is applied first (ADR-007 as amended). When a release reaches `main` (production), `infra.yml` plans again, then its **apply** job waits for
   you (the `production-infra` Environment). Read the production plan in the summary, then approve.
3. A second run on an unchanged tree plans "No changes".

Until step 2 is done the plan and apply jobs skip (no `TF_STATE_BUCKET`), so nothing fails while the account is
empty.

**A local plan**, with your own credentials:

```bash
cd infra/terraform/envs/production
terraform init -backend-config="bucket=$(terraform -chdir=../../bootstrap output -raw state_bucket)"
TF_VAR_account_id=<the account ID> terraform plan
```

## Alarms

The alarms ([DEPLOYMENT.md "Alarms and the dashboard"](../docs/DEPLOYMENT.md#alarms-and-the-dashboard)) email the
SNS topic `khanha-alerts`, which the **bootstrap** creates in ap-south-1 and in us-east-1, subscribed to
`alert_email`. It lives there so the address stays in the untracked `terraform.tfvars`: production's plans are public.
`modules/observability` names both topics' ARNs rather than looking them up, so production plans and applies whether
or not the bootstrap has been re-applied; until it has, the alarms change state but email nobody. After re-applying
it:

- AWS sends one "Subscription Confirmation" email per region (two in all). Open each link; an unconfirmed
  subscription receives nothing. SNS → Subscriptions shows both as **Confirmed** afterwards.
- Confirm within **three days**: SNS deletes a subscription left unconfirmed, and the topic then has no subscriber,
  so every alarm in that region emails nobody without any error (the P8 drill found both topics empty, 14 December
  2026). Check with `aws sns list-subscriptions-by-topic --region <region> --topic-arn <arn>` in both regions; an
  empty list means re-apply the bootstrap, which re-creates the subscription, and confirm again.
- Seeing one fire is a Closing P8 step (DEPLOYMENT.md, "Seen firing").

## The host

One EC2 `t4g.micro` (about $9.20 a month with its public address and disk), Amazon Linux 2023 on arm64. Its first
boot installs docker, the compose plugin and 2 GB of swap (`modules/compute/user-data.sh`); nothing is built on it.
The app arrives through the SSM document `khanha-deploy`, which writes `infra/host/*` to `/opt/khanha`, enables the
host-metrics timer and runs `apply-release.sh`: with candidate tags from `deploy-production.yml` ([DEPLOYMENT.md "Production releases"](../docs/DEPLOYMENT.md#production-releases)), or with none, the tags in
`/khanha/production/release` (`"<web-tag> <server-tag>"`, the last release that passed). A State Manager association
runs it once on every new host, so a replaced machine comes back on that release by itself; before the first release
it does nothing.

- **A shell on it:** Systems Manager → Session Manager → Start session (no SSH, no key).
- **Replacing it** (a newer AMI or boot script, which plans ignore on a running host): from a local checkout with
  credentials, `terraform apply -replace=module.compute.aws_instance.this`, with the user's explicit approval. The
  VPC origin is bound to the instance: CloudFront reaches a new one only after that apply completes (up to 15
  minutes). The distribution stays pay-as-you-go, because CloudFront's flat-rate Free plan does not take VPC origins.
- **Its settings** are Parameter Store's `/khanha/production/*`, one variable each, written by `modules/secrets` from
  `envs/production/main.tf`. A changed setting reaches the containers on the next deploy of a new release, or on a
  reload (the secret's paragraph below). Production's
  `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are the defaults in `envs/production/variables.tf`, and the project's
  ref is `PRODUCTION_REF` in `server/scripts/db-push.sh` (the deploy migrates and smokes that project): a new Supabase
  project changes all three in one PR ([DEPLOYMENT.md "Production first-time setup"](../docs/DEPLOYMENT.md#production-first-time-setup)).

## The edge and the domain

One CloudFront distribution (`modules/cdn`): the app from the host, `/api/*` never cached, `/media/*` from the
bucket (`stores/*` only: `private/`, a complaint's photo, is a 404 here and refused by the bucket policy; a CloudFront Function strips `/media`, since the keys are `stores/…`), `www.` answered with a 301 to the apex.
The domain goes live in two applies (the user, 19 November 2026):

1. With `domain_live = false` (`envs/production/variables.tf`) the Route 53 zone exists and the app answers at
   `terraform output cloudfront_domain` (the `d….cloudfront.net` name, also in the plan's summary once applied).
2. **(user)** At the registrar of `khanha.in`, set the four name servers from `terraform output name_servers`.
   `dig NS khanha.in +short` shows them once the change has spread (minutes to hours). Some networks answer port 53
   from their own cache; if `dig` disagrees with the registrar, ask over HTTPS:
   `curl -s 'https://cloudflare-dns.com/dns-query?name=khanha.in&type=NS' -H 'accept: application/dns-json'` must
   list exactly the four from `terraform output name_servers` (another Route 53 zone's would look alike). Done for
   `khanha.in` on 20 November 2026 (Porkbun).
3. A one-line PR sets `domain_live = true`. Its apply requests the certificate (us-east-1), validates it through the
   zone, attaches `khanha.in`, `www.`, `staff.` and `admin.`, and points their A and AAAA records at the distribution.

The certificate is not requested earlier: before the delegation it would fail validation after 72 hours.

**Media.** `khanha-media-production-<account>`: private, read by CloudFront through origin access control, written
by the host's role and by browsers through the API's presigned form (CORS for the three hosts and the CloudFront
name). Old object versions expire after 30 days, those under `private/` (a complaint's photo) after 1; an object tagged `stage=original` (an upload never processed or
swept) after a day; the API's presigned form adds the tag.

## Staging

`envs/staging` (P8, "Later: staging on AWS", brought forward on 17 November 2026) is production's shape with
staging's names: its own VPC, host, bucket and distribution, the repositories `khanha/staging/web` and
`khanha/staging/server`, Parameter Store's `/khanha/staging/*` and the secret `khanha/staging/app`. Its hosts are
`staging.khanha.in`, `staff.staging.khanha.in` and `admin.staging.khanha.in`, in production's zone (no new zone, no
registrar change). It keeps logs for 14 days and has no alarms: CloudWatch's free 10 alarms are all production's, and
of the 10 free custom metrics production uses 9 and staging's host timer 2, so the 11th is billed (about $0.30 a month,
accepted for the reconciliation alarm). Staging's deploy role reaches staging's repositories, document,
hosts (tag `env = staging`) and release parameter only (`bootstrap/tests`), and production's role likewise only
production's.

Once, by the user, in this order:

1. Re-apply the bootstrap (section 1): the plan adds the `staging-apply` and `staging-deploy` roles and their policies,
   and updates production's deploy policy in place (named repositories and the `env = production` host tag).
2. Create the `staging-infra` and `staging` Environments and set their `AWS_ROLE_ARN` (section 2).
3. Approve the first **apply-staging** run (about 15 minutes: the certificate and the VPC origin).
4. Put the staging project's secret key into `khanha/staging/app` ([Changing a secret](#changing-a-secret)).
5. In the staging Supabase project → Authentication → URL Configuration: Site URL `https://staging.khanha.in`, and
   `https://<host>/**` for each of the three staging hosts as redirect URLs. The app passes no `redirectTo`, so every
   link Supabase emails (confirmation, password reset) goes to the Site URL.

6. In the `staging` Environment: secrets `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` for the **staging**
   project, and `SMOKE_PASSWORD`; variable `SMOKE_EMAIL` (the seeded customer the browser smoke orders as).

The app then reaches staging with the next green push to `dev`, or Actions → deploy-staging → Run workflow
([DEPLOYMENT.md "Staging deploys"](../docs/DEPLOYMENT.md#staging-deploys)).

## Changing a secret

The app's one secret per environment, `khanha/production/app` (and `khanha/staging/app`), is a JSON object of keys:
`SUPABASE_SECRET_KEY` (required), `PICKUP_CODE_SECRET` (at least 32 characters), and `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (all three or none; without them push notifications stay off, silently), and
`WHATSAPP_PROVIDER` (`meta`) with `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` (all four or
none; without them WhatsApp stays off and its webhook is 404; [DEPLOYMENT.md](../docs/DEPLOYMENT.md#whatsapp)), with
`WHATSAPP_PLATFORM_PHONE_NUMBER_ID` and `AUTH_SMS_HOOK_SECRET` for phone codes (P15; DEPLOYMENT.md "WhatsApp" step 6)
and, with `WHATSAPP_PLATFORM_NUMBER`, the shared KhaNha number cafés without their own can use (P16),
and the payment provider's keys: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` (test keys in
staging's secret, live keys in production's; `PAYMENT_PROVIDER` itself is a parameter), or `CASHFREE_APP_ID` and
`CASHFREE_SECRET_KEY` after the switch ([PAYMENTS.md](../docs/PAYMENTS.md)).
`render-env.sh` copies every key into the API's environment. Set it in the console (Secrets Manager → the secret → Retrieve secret
value → Edit), never in Terraform or the repository: Terraform creates only the container. (A parameter or a file in
`infra/host` is Terraform's: after every apply `infra.yml` starts the deploy workflow's reload job, which re-applies the
recorded release inside the deploy lock and smokes it, `scripts/ci/deploy-reload.sh`; production's waits for the
`production` approval like any deploy.) Until it has a value, a
deploy fails at `render-env.sh`. A changed value reaches the containers on the next deploy **of a new release**:
`deploy-production.yml` stops when the host already runs the tags it is given, so re-running it for the same tag
changes nothing. Without a new release, reload it yourself: Systems Manager → Run Command → `khanha-deploy`, both tags
empty, the host as the target. It re-renders the env files from the parameters and the secret and restarts the
containers on the recorded release, returning to it if `/api/ready` never answers.

## Moving to another account

Everything account-specific is a variable or an output, so the setup can move (after the credits end, if it ever has
to): bootstrap in the new account, connect GitHub to its outputs, apply with `domain_live = false` (with `true` the
apply would wait on a certificate the old zone cannot validate), re-enter the secret and the parameters, copy the
media bucket, deploy the last release and smoke-test it at the new CloudFront hostname. Then, at cutover, remove the
domain from the old distribution, point the registrar at the new zone's name servers, and apply `domain_live = true`
in the new account ([The edge and the domain](#the-edge-and-the-domain)). **Remove first, then add**: CloudFront refuses
an alias held by another account's distribution, so `khanha.in` is down for 5 to 15 minutes at cutover (accepted).

## Rebuilding from an empty account

When the old account is gone (not moved: [Moving to another account](#moving-to-another-account) covers that), in
this order:

1. **Bootstrap** in the new account (section 1). A new account may refuse CloudFront until AWS verifies it; if an
   apply fails with "account must be verified", open a support case and wait.
2. **Connect GitHub** to its outputs (section 2), the release App included.
3. **Apply production once from your machine**, with your admin credentials (the block in section 3, then
   `terraform apply`), and `domain_live = false` in an untracked `terraform.tfvars`. CI cannot do this first apply:
   `infra.yml` runs only on a change under `infra/terraform/`, its apply waits on the plan of both roots, and
   staging's plan fails until production's zone exists. With `domain_live = true` the apply would wait on a
   certificate the new zone cannot yet validate.
4. **Point the registrar** at the new zone's four name servers (`terraform output name_servers`), wait for the
   delegation, remove `domain_live` from `terraform.tfvars` (its default is `true`) and apply again.
5. **The secret and Supabase**: the secret's keys ([Changing a secret](#changing-a-secret)), and, for a new Supabase
   project, [DEPLOYMENT.md "Production first-time setup"](../docs/DEPLOYMENT.md#production-first-time-setup) (its
   URL, key and ref land in one PR, before the first release).
6. **The first release**: Actions → deploy-production → Run workflow with the latest release tag. There is nothing to
   roll back to yet ([The first production release](../docs/DEPLOYMENT.md#the-first-production-release)).
7. **Data**: on a new Supabase project, `pnpm run seed --production` and the accounts (first-time setup, steps 4–8).
   Photos live in the old account's bucket; with no copy of it, owners upload them again.
8. **Staging** last ([Staging](#staging)): it reads production's zone.

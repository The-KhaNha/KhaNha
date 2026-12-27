# Staging's root (P8, "Later: staging on AWS", brought forward on 17 November 2026): the same modules as production,
# with staging's names, in the same account. It is kept apart by name (khanha-staging, /khanha/staging, the
# khanha/staging/* repositories), by tag (env = staging, versions.tf) and by role (the bootstrap's staging roles). It
# deploys dev (deploy-staging.yml) and is applied from dev, before the same change reaches production from main.

locals {
  name        = "khanha-staging"
  environment = "staging"
  # Production's zone (envs/production creates it); staging's hosts are a subdomain of it (the user, 18 November 2026).
  zone   = "khanha.in"
  domain = "staging.${local.zone}"
  # The customer, staff and admin hosts, in that order (D3, PR 05b); no www. on staging.
  hosts          = [local.domain, "staff.${local.domain}", "admin.${local.domain}"]
  parameter_path = "/khanha/${local.environment}"
  secret_name    = "khanha/${local.environment}/app"
  media_bucket   = "khanha-media-${local.environment}-${var.account_id}"
  # compose.prod.yml's awslogs groups; host-metrics.sh publishes to KhaNha/<environment>.
  log_group_prefix  = "/khanha/${local.environment}"
  metrics_namespace = "KhaNha/${local.environment}"
}

data "aws_route53_zone" "khanha" {
  name = local.zone
}

module "network" {
  source = "../../modules/network"
  name   = local.name
}

module "ecr" {
  source = "../../modules/ecr"
  # Repositories of staging's own, so no number of dev merges can evict a production release image (P8 plan); the
  # bootstrap's staging deploy role pushes to these and no others.
  repositories = ["khanha/staging/web", "khanha/staging/server"]
}

module "iam" {
  source            = "../../modules/iam"
  name              = "${local.name}-host"
  account_id        = var.account_id
  region            = var.region
  repository_arns   = module.ecr.repository_arns
  parameter_path    = local.parameter_path
  secret_name       = local.secret_name
  log_group_prefix  = local.log_group_prefix
  metrics_namespace = local.metrics_namespace
  media_bucket      = local.media_bucket
}

module "secrets" {
  source         = "../../modules/secrets"
  parameter_path = local.parameter_path
  secret_name    = local.secret_name
  parameters = {
    APP_ENV                  = local.environment
    SUPABASE_URL             = var.supabase_url
    SUPABASE_PUBLISHABLE_KEY = var.supabase_publishable_key
    CLIENT_ORIGIN            = join(",", [for host in local.hosts : "https://${host}"])
    CUSTOMER_HOST            = local.hosts[0]
    STAFF_HOST               = local.hosts[1]
    ADMIN_HOST               = local.hosts[2]
    # CloudFront, then the web container's nginx: the same path as production's.
    TRUST_PROXY_HOPS    = "2"
    LOG_LEVEL           = "info"
    MEDIA_BUCKET        = local.media_bucket
    AWS_REGION          = var.region
    MEDIA_UPLOAD_ORIGIN = "https://${module.media.regional_domain_name}"
    # Razorpay in test mode (staging is always test, production always live; docs/PAYMENTS.md "Razorpay"). The API
    # refuses to start with it and no keys: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET go in the
    # secret khanha/staging/app first. The origins open the web's CSP to Razorpay's checkout popup.
    PAYMENT_PROVIDER    = "razorpay"
    PAYMENT_SDK_ORIGINS = "https://checkout.razorpay.com https://api.razorpay.com https://lumberjack.razorpay.com"
  }
}

module "media" {
  source = "../../modules/media"
  bucket = local.media_bucket
  upload_origins = concat(
    [for host in local.hosts : "https://${host}"],
    ["https://${module.cdn.domain_name}"],
  )
}

module "cdn" {
  source = "../../modules/cdn"
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  name    = local.name
  domain  = local.domain
  www     = false
  zone_id = data.aws_route53_zone.khanha.zone_id
  # The zone is delegated already, so the certificate and the hosts come with the first apply.
  domain_live                = true
  vpc_id                     = module.network.vpc_id
  instance_arn               = module.compute.instance_arn
  instance_private_dns       = module.compute.private_dns
  host_security_group_id     = module.network.host_security_group_id
  media_bucket               = module.media.bucket
  media_bucket_arn           = module.media.arn
  media_regional_domain_name = module.media.regional_domain_name
}

module "compute" {
  source                = "../../modules/compute"
  name                  = local.name
  environment           = local.environment
  subnet_id             = module.network.public_subnet_ids[0]
  security_group_ids    = [module.network.host_security_group_id]
  instance_profile_name = module.iam.instance_profile_name
  image_prefix          = dirname(module.ecr.repository_urls["khanha/staging/web"])
  # The bootstrap's staging deploy role may run this document and no other.
  deploy_document_name = "khanha-staging-deploy"
  host_dir             = "${path.module}/../../../host"
}

# Logs only. The alarms, metric filters and dashboard stay production's (modules/observability): CloudWatch's free
# allowance is 10 alarms and 10 custom metrics; production uses all 10 alarms and 9 metrics, and staging's host timer
# adds 2 more metrics, so one is billed (about $0.30 a month, accepted for the reconciliation alarm).
# Declined on purpose: AWS-0017, a customer-managed key ($1 a month, ADR-011); CloudWatch encrypts logs at rest anyway.
#trivy:ignore:AWS-0017
resource "aws_cloudwatch_log_group" "service" {
  for_each          = toset(["api", "web", "worker", "reconciler"])
  name              = "${local.log_group_prefix}/${each.key}"
  retention_in_days = 14
}

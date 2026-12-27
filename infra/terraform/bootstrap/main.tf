# Run once by the user, with their own administrator credentials (infra/README.md). Everything after this is applied
# by GitHub Actions through the roles created here.

data "aws_caller_identity" "current" {}

locals {
  account_id = data.aws_caller_identity.current.account_id
  # Bucket names are global: the account ID keeps the name free when the setup moves to another account.
  state_bucket = "khanha-tfstate-${local.account_id}"

  # Each role is trusted by one GitHub Environment of this repository, never by a branch or a pull request.
  # infra-plan is read-only and may run on pull requests; both applies and production's deploy need the user's approval
  # in GitHub (staging's apply since the security scan of 27 December 2026, F1: its role is admin on this account).
  # Staging's deploy runs on every green dev push (deploy-staging.yml), so its Environment has no reviewer and its role
  # reaches staging's resources only.
  roles = {
    plan           = "infra-plan"
    apply          = "production-infra"
    deploy         = "production"
    staging-apply  = "staging-infra"
    staging-deploy = "staging"
  }

  # What each deploy role may touch: its environment's repositories, deploy document, hosts and release parameter.
  deploy_scopes = {
    deploy = {
      environment  = "production"
      repositories = ["khanha/web", "khanha/server"]
      document     = "khanha-deploy"
    }
    staging-deploy = {
      environment  = "staging"
      repositories = ["khanha/staging/web", "khanha/staging/server"]
      document     = "khanha-staging-deploy"
    }
  }
}

# --- Terraform state ---------------------------------------------------------------------------------------------

# Declined on purpose (trivy config, ci.yml static-analysis): AWS-0089, access logging. It needs a second bucket for
# a bucket only Terraform touches; CloudTrail's free event history already records who changed it.
#trivy:ignore:AWS-0089
resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

# Declined on purpose: AWS-0132, a customer-managed KMS key ($1 a month for no gain here; ADR-011).
#trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

data "aws_iam_policy_document" "state_tls_only" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "state" {
  bucket = aws_s3_bucket.state.id
  policy = data.aws_iam_policy_document.state_tls_only.json
}

# --- GitHub Actions: OIDC and the three roles --------------------------------------------------------------------

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "trust" {
  for_each = local.roles

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repository}:environment:${each.value}"]
    }
  }
}

resource "aws_iam_role" "github" {
  for_each = local.roles

  name                 = "khanha-github-${each.key}"
  assume_role_policy   = data.aws_iam_policy_document.trust[each.key].json
  max_session_duration = 3600
}

# plan: reads everything Terraform refreshes, and writes only the state's lock file.
resource "aws_iam_role_policy_attachment" "plan_read_only" {
  role       = aws_iam_role.github["plan"].name
  policy_arn = "arn:aws:iam::aws:policy/ReadOnlyAccess"
}

data "aws_iam_policy_document" "plan_lock" {
  statement {
    actions   = ["s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/*.tflock"]
  }
}

resource "aws_iam_role_policy" "plan_lock" {
  name   = "state-lock"
  role   = aws_iam_role.github["plan"].id
  policy = data.aws_iam_policy_document.plan_lock.json
}

# apply: creates and changes whatever envs/production describes, including IAM roles. Its guard is the trust policy
# (only the production-infra Environment, which waits for the user's approval) rather than a narrow policy.
# ponytail: broad apply role; narrow it to the services in use once PRs 02–08 have settled what they are.
resource "aws_iam_role_policy_attachment" "apply_admin" {
  for_each   = toset(["apply", "staging-apply"])
  role       = aws_iam_role.github[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

# The production apply's attachment predates staging's.
moved {
  from = aws_iam_role_policy_attachment.apply_admin
  to   = aws_iam_role_policy_attachment.apply_admin["apply"]
}

# deploy, staging-deploy: push their environment's two images, run its deploy document on its hosts, read and write
# its release parameter. Neither reaches the other environment's repositories, document, hosts or parameter.
data "aws_iam_policy_document" "deploy" {
  for_each = local.deploy_scopes

  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid = "EcrPush"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:BatchGetImage",
      "ecr:CompleteLayerUpload",
      "ecr:DescribeImages",
      "ecr:GetDownloadUrlForLayer", # the deploy pulls what it pushed and smokes it
      "ecr:InitiateLayerUpload",
      "ecr:PutImage",
      "ecr:UploadLayerPart",
    ]
    resources = [for repository in each.value.repositories : "arn:aws:ecr:${var.region}:${local.account_id}:repository/${repository}"]
  }
  statement {
    sid       = "RunDeployDocument"
    actions   = ["ssm:SendCommand"]
    resources = ["arn:aws:ssm:${var.region}:${local.account_id}:document/${each.value.document}"]
  }
  statement {
    sid       = "OnItsEnvironmentsHostsOnly"
    actions   = ["ssm:SendCommand"]
    resources = ["arn:aws:ec2:${var.region}:${local.account_id}:instance/*"]
    condition {
      test     = "StringEquals"
      variable = "ssm:resourceTag/app"
      values   = ["khanha"]
    }
    condition {
      test     = "StringEquals"
      variable = "ssm:resourceTag/env"
      values   = [each.value.environment]
    }
  }
  statement {
    sid       = "FollowTheCommand"
    actions   = ["ssm:GetCommandInvocation", "ssm:ListCommandInvocations", "ec2:DescribeInstances"]
    resources = ["*"]
  }
  statement {
    sid       = "ReleaseParameter"
    actions   = ["ssm:GetParameter", "ssm:PutParameter"]
    resources = ["arn:aws:ssm:${var.region}:${local.account_id}:parameter/khanha/${each.value.environment}/release"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  for_each = local.deploy_scopes

  name   = "deploy"
  role   = aws_iam_role.github[each.key].id
  policy = data.aws_iam_policy_document.deploy[each.key].json
}

moved {
  from = aws_iam_role_policy.deploy
  to   = aws_iam_role_policy.deploy["deploy"]
}

# --- The budget ----------------------------------------------------------------------------------------------------

resource "aws_budgets_budget" "monthly" {
  name         = "khanha-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # Credits are left out on purpose: counted, they net the bill to about $0 and the alert would never fire while
  # they last. The alert follows what the month really costs.
  cost_types {
    include_credit = false
    include_refund = false
  }

  dynamic "notification" {
    for_each = [50, 80, 100]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      notification_type          = "ACTUAL"
      subscriber_email_addresses = [var.alert_email]
    }
  }

  # A month heading past the ceiling, warned before it gets there.
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}

# --- The alarms' topics ----------------------------------------------------------------------------------------------

# Here rather than in production's root, so the address stays in the untracked terraform.tfvars and never reaches a
# public plan. The production root finds the topics by name (modules/observability). One per region: an alarm can
# only notify a topic in its own region, and CloudFront's and ACM's metrics are in us-east-1. Each subscription
# waits for the user to click the confirmation email AWS sends.
# Declined on purpose: AWS-0095 and AWS-0136, encryption. A CloudWatch alarm cannot publish to a topic under the
# AWS-managed SNS key, and a customer-managed key is $1 a month per region (ADR-011) to guard alarm names.
#trivy:ignore:AWS-0095
#trivy:ignore:AWS-0136
resource "aws_sns_topic" "alerts" {
  name = "khanha-alerts"
}

resource "aws_sns_topic_subscription" "alerts" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

#trivy:ignore:AWS-0095
#trivy:ignore:AWS-0136
resource "aws_sns_topic" "alerts_us_east_1" {
  provider = aws.us_east_1
  name     = "khanha-alerts"
}

resource "aws_sns_topic_subscription" "alerts_us_east_1" {
  provider  = aws.us_east_1
  topic_arn = aws_sns_topic.alerts_us_east_1.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

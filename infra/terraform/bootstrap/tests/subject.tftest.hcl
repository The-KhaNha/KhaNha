# The roles trust the repository's immutable OIDC subject (owner@id/name@id). The plain owner/name form is refused at
# plan time, instead of failing every workflow with "Not authorized to perform sts:AssumeRoleWithWebIdentity".

mock_provider "aws" {
  # A mocked document's json is a random string, which the role resources refuse as a policy.
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
}

# The alarm topic in us-east-1 (main.tf): without its own mock, the alias would look for real credentials.
mock_provider "aws" {
  alias = "us_east_1"
}

variables {
  alert_email = "alerts@example.com"
}

run "the_default_plans" {
  command = plan
}

run "owner_slash_name_is_refused" {
  command = plan

  variables {
    github_repository = "The-KhaNha/KhaNha"
  }

  expect_failures = [var.github_repository]
}

# Staging's deploy runs with no reviewer on every green dev push, so neither deploy role may reach the other
# environment: its repositories, deploy document, hosts (by the env tag) or release parameter.
run "each_deploy_role_reaches_its_own_environment_only" {
  command = plan

  assert {
    condition = alltrue(flatten([
      for s in data.aws_iam_policy_document.deploy["staging-deploy"].statement :
      [for r in s.resources : strcontains(r, "staging") if contains(["EcrPush", "RunDeployDocument", "ReleaseParameter"], s.sid)]
    ]))
    error_message = "Staging's deploy role must reach staging's repositories, document and parameter only."
  }

  assert {
    condition = alltrue(flatten([
      for s in data.aws_iam_policy_document.deploy["deploy"].statement :
      [for r in s.resources : !strcontains(r, "staging") && !endswith(r, "/*") if contains(["EcrPush", "RunDeployDocument", "ReleaseParameter"], s.sid)]
    ]))
    error_message = "Production's deploy role must name production's repositories, document and parameter, never a wildcard."
  }

  assert {
    condition = alltrue([
      for role, env in { deploy = "production", staging-deploy = "staging" } :
      anytrue([
        for s in data.aws_iam_policy_document.deploy[role].statement :
        anytrue([for c in coalesce(s.condition, []) : c.variable == "ssm:resourceTag/env" && length(c.values) == 1 && contains(c.values, env)])
        if s.sid == "OnItsEnvironmentsHostsOnly"
      ])
    ])
    error_message = "Each deploy role may send commands only to hosts tagged with its own env."
  }

  assert {
    condition     = aws_iam_role.github["staging-deploy"].name == "khanha-github-staging-deploy"
    error_message = "Staging's deploy role keeps its name (its Environment's AWS_ROLE_ARN)."
  }
}

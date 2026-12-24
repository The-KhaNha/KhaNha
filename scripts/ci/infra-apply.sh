#!/usr/bin/env bash
# Applies the Terraform root in the working directory (infra.yml's apply jobs), then reloads its host when the apply
# changed what a running host reads: a Parameter Store value (module.secrets) or the deploy document, which carries
# every file in infra/host. Without the reload a changed parameter waited for the next release to reach the containers
# (24 December 2026). The reload is deploy-host.sh with no tags: the host re-renders its environment and restarts on its
# recorded release. DEPLOY_ENV and DEPLOY_DOCUMENT pick the host, as for deploy-host.sh. A secret edited in the console
# is not Terraform's: reload by hand (infra/README.md "Changing a secret").
# INFRA_RELOAD_COMMAND replaces the reload (tests).
set -euo pipefail
reload=${INFRA_RELOAD_COMMAND:-"$(dirname "$0")/deploy-host.sh"}

terraform plan -input=false -no-color -lock-timeout=5m -out=tfplan
changed=$(terraform show -json tfplan | jq -r '
  [.resource_changes[]?
   | select(.change.actions != ["no-op"] and .change.actions != ["read"])
   | .address
   | select(test("^module\\.secrets\\.aws_ssm_parameter\\.|^module\\.compute\\.aws_ssm_document\\.deploy$"))]
  | join(" ")')
terraform apply -input=false -no-color -lock-timeout=5m tfplan

if [ -n "$changed" ]; then
  echo "infra-apply: the host reads what changed ($changed): reloading it"
  "$reload"
else
  echo "infra-apply: nothing the host reads changed"
fi

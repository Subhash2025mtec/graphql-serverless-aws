#!/usr/bin/env bash
# One-time AWS account bootstrap. Run it in AWS CloudShell (already logged in as the account owner):
#
#   curl -fsSLO https://raw.githubusercontent.com/Subhash2025mtec/graphql-serverless-aws/main/scripts/aws-account-setup.sh
#   bash aws-account-setup.sh you@example.com
#
# Creates:
#   - IAM user "deployer"          (AdministratorAccess) -> used only by Terraform inside the Codespace
#   - IAM user "readonly-auditor"  (ReadOnlyAccess)      -> for reviewing the deployment, cannot change anything
#   - A $10/month cost budget (credits excluded) that e-mails you at $1 / $5 / $8 actual and $10 forecasted spend
# and prints one access key per user. GitHub Actions does NOT use these keys (it uses OIDC).
set -euo pipefail

EMAIL="${1:-}"
if [ -z "$EMAIL" ]; then
  echo "usage: bash aws-account-setup.sh <your-email-for-budget-alerts>" >&2
  exit 1
fi

ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
echo "AWS account: $ACCOUNT_ID"

ensure_user() {
  local user="$1" policy="$2"
  if aws iam get-user --user-name "$user" > /dev/null 2>&1; then
    echo "IAM user $user already exists"
  else
    aws iam create-user --user-name "$user" --tags Key=Project,Value=graphql-demo > /dev/null
    echo "Created IAM user $user"
  fi
  aws iam attach-user-policy --user-name "$user" --policy-arn "arn:aws:iam::aws:policy/$policy"
}

new_key() {
  local user="$1"
  local count
  count=$(aws iam list-access-keys --user-name "$user" --query 'length(AccessKeyMetadata)' --output text)
  if [ "$count" -ge 2 ]; then
    echo "  $user already has 2 access keys - delete one in IAM first" >&2
    return 1
  fi
  aws iam create-access-key --user-name "$user" \
    --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text
}

# E-mail at $1, $5 and $8 actual spend and when the month is forecast to exceed $10.
# Credits are excluded so real usage is visible even while free-plan credits pay for it.
budget_alerts() {
  local email="$1" out="" sep=""
  for spec in ACTUAL:10 ACTUAL:50 ACTUAL:80 FORECASTED:100; do
    out+="$sep{\"Notification\":{\"NotificationType\":\"${spec%%:*}\",\"ComparisonOperator\":\"GREATER_THAN\",\"Threshold\":${spec##*:},\"ThresholdType\":\"PERCENTAGE\"},\"Subscribers\":[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$email\"}]}"
    sep=","
  done
  echo "[$out]"
}

ensure_user deployer AdministratorAccess
ensure_user readonly-auditor ReadOnlyAccess

# Monthly cost budget with e-mail alerts (skip if it already exists)
if aws budgets describe-budget --account-id "$ACCOUNT_ID" --budget-name monthly-10-usd > /dev/null 2>&1; then
  echo "Budget monthly-10-usd already exists"
else
  aws budgets create-budget --account-id "$ACCOUNT_ID" \
    --budget '{"BudgetName":"monthly-10-usd","BudgetLimit":{"Amount":"10","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST","CostTypes":{"IncludeCredit":false,"IncludeRefund":false}}' \
    --notifications-with-subscribers "$(budget_alerts "$EMAIL")"
  echo "Created budget monthly-10-usd (alerts to $EMAIL)"
fi

read -r DEPLOY_ID DEPLOY_SECRET < <(new_key deployer)
read -r RO_ID RO_SECRET < <(new_key readonly-auditor)

cat <<EOF

==========================================================================
 Copy these now - the secret keys are shown only once.
==========================================================================
 deployer          (-> GitHub Codespaces secrets)
   AWS_ACCESS_KEY_ID      = $DEPLOY_ID
   AWS_SECRET_ACCESS_KEY  = $DEPLOY_SECRET

 readonly-auditor  (-> 'aws configure --profile readonly' on your laptop)
   Access key ID          = $RO_ID
   Secret access key      = $RO_SECRET
==========================================================================
 Then clear this screen:  clear
EOF

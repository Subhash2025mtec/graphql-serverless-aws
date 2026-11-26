#!/usr/bin/env bash
# Creates a private, versioned, encrypted S3 bucket for Terraform state and writes infra/backend.hcl.
# Safe to run more than once. Run from the repository root:  bash scripts/bootstrap-tf-state.sh
set -euo pipefail
cd "$(dirname "$0")/.."

REGION="${AWS_DEFAULT_REGION:-${AWS_REGION:-us-east-1}}"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BUCKET="graphql-demo-tfstate-${ACCOUNT_ID}"

if aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  echo "State bucket $BUCKET already exists"
else
  echo "Creating state bucket $BUCKET in $REGION"
  if [ "$REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" > /dev/null
  else
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGION" \
      --create-bucket-configuration LocationConstraint="$REGION" > /dev/null
  fi
fi

aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket "$BUCKET" \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-public-access-block --bucket "$BUCKET" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

cat > infra/backend.hcl <<EOF
bucket       = "${BUCKET}"
key          = "graphql-demo/prod/terraform.tfstate"
region       = "${REGION}"
encrypt      = true
use_lockfile = true
EOF

echo "Wrote infra/backend.hcl. Next:  cd infra && terraform init -backend-config=backend.hcl"

#!/usr/bin/env bash
# Deploys a release archive that is already stored in S3 to AWS Amplify Hosting and waits for it.
#   usage: amplify-deploy.sh <amplify-app-id> <branch> <s3://bucket/key.zip>
set -euo pipefail

APP_ID="$1"
BRANCH="$2"
ARCHIVE="$3"

# Amplify downloads the archive through a short-lived pre-signed URL - the bucket itself stays private.
URL=$(aws s3 presign "$ARCHIVE" --expires-in 3600)
JOB_ID=$(aws amplify start-deployment --app-id "$APP_ID" --branch-name "$BRANCH" \
  --source-url "$URL" --query jobSummary.jobId --output text)
echo "Amplify job $JOB_ID started for $ARCHIVE"

for _ in $(seq 1 60); do
  STATUS=$(aws amplify get-job --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" \
    --query job.summary.status --output text)
  case "$STATUS" in
    SUCCEED) echo "Amplify job $JOB_ID succeeded"; exit 0 ;;
    FAILED|CANCELLED) echo "::error::Amplify job $JOB_ID $STATUS"; exit 1 ;;
  esac
  sleep 5
done

echo "::error::Amplify job $JOB_ID did not finish in time"
exit 1

#!/usr/bin/env bash
# Builds the React app against the deployed stack and publishes it to Amplify Hosting (manual zip deploy).
# Needs: .local/cdk-outputs.json from `npm run deploy:infra`, and AWS credentials.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=.local/cdk-outputs.json
[ -f "$OUT" ] || { echo "Missing $OUT: run npm run deploy:infra first" >&2; exit 1; }
get() { node -e "console.log(require('./$OUT').BlanketRun['$1'])"; }

APP_ID=$(get AmplifyAppId)
REGION=$(get Region)
export VITE_API_URL=$(get ApiUrl)
export VITE_USER_POOL_ID=$(get UserPoolId)
export VITE_USER_POOL_CLIENT_ID=$(get UserPoolClientId)
export VITE_AUTH=cognito

echo "Building web app for $VITE_API_URL …"
npm run build -w @blanketrun/web >/dev/null

ZIP=$(mktemp -d)/web.zip
(cd packages/web/dist && zip -qr "$ZIP" .)

echo "Uploading to Amplify app $APP_ID (branch main) …"
read -r JOB_ID UPLOAD_URL < <(aws amplify create-deployment --region "$REGION" --app-id "$APP_ID" --branch-name main \
  --query '[jobId, zipUploadUrl]' --output text)
curl -sf -X PUT -H 'Content-Type: application/zip' --upload-file "$ZIP" "$UPLOAD_URL" >/dev/null
aws amplify start-deployment --region "$REGION" --app-id "$APP_ID" --branch-name main --job-id "$JOB_ID" >/dev/null

for _ in $(seq 1 60); do
  STATUS=$(aws amplify get-job --region "$REGION" --app-id "$APP_ID" --branch-name main --job-id "$JOB_ID" --query 'job.summary.status' --output text)
  case "$STATUS" in
    SUCCEED) echo "Live: $(get WebUrl)"; exit 0 ;;
    FAILED|CANCELLED) echo "Amplify deployment $STATUS" >&2; exit 1 ;;
  esac
  sleep 3
done
echo "Timed out waiting for Amplify (job $JOB_ID)" >&2; exit 1

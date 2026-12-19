#!/usr/bin/env bash
# Adds a signed-up user to the `coordinators` group (race test, audit, magic links). They must sign out and in again.
# Usage: npm run make-coordinator -- someone@example.org
set -euo pipefail
cd "$(dirname "$0")/.."
EMAIL=${1:?usage: make-coordinator <email>}
OUT=.local/cdk-outputs.json
get() { node -e "console.log(require('./$OUT').BlanketRun['$1'])"; }
POOL=$(get UserPoolId); REGION=$(get Region)
USERNAME=$(aws cognito-idp list-users --region "$REGION" --user-pool-id "$POOL" --filter "email = \"$EMAIL\"" --query 'Users[0].Username' --output text)
[ "$USERNAME" != "None" ] || { echo "No user with that email has signed up yet." >&2; exit 1; }
aws cognito-idp admin-add-user-to-group --region "$REGION" --user-pool-id "$POOL" --username "$USERNAME" --group-name coordinators
echo "Added to coordinators. Sign out and back in to get the new group in your token."

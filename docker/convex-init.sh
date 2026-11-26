#!/bin/sh
# Deploys LendLoop's Convex functions to the self-hosted backend and seeds data.
# Idempotent: safe on every `docker compose up`.
set -eu

CONVEX_SELF_HOSTED_ADMIN_KEY="$(cat /keys/admin_key)"
export CONVEX_SELF_HOSTED_ADMIN_KEY

echo "convex-init: setting environment variables"
for name in CLERK_JWT_ISSUER_DOMAIN APP_TIME_ZONE ADMIN_EMAILS DEMO_MODE \
  CONVEX_TO_N8N_SECRET N8N_TO_CONVEX_SECRET DISCORD_URL_KEY N8N_WEBHOOK_URL \
  S3_ENDPOINT S3_PUBLIC_ENDPOINT S3_BUCKET S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY; do
  value="$(printenv "$name" || true)"
  if [ -n "$value" ]; then
    npx convex env set "$name" "$value" >/dev/null
  else
    # Convex keeps env across restarts, so a value cleared in .env must be removed.
    npx convex env remove "$name" >/dev/null 2>&1 || true
  fi
done

echo "convex-init: deploying functions"
npx convex deploy --yes

echo "convex-init: creating the photo bucket"
npx convex run photos:ensureBucket

if [ -f convex/seed.ts ]; then
  echo "convex-init: seeding demo data"
  npx convex run seed:run
  if [ "${DEMO_MODE:-}" = "true" ]; then
    echo "convex-init: uploading the demo tools' illustrations"
    npx tsx scripts/seed-photos.mts
    npx convex run seed:linkPhotos
  fi
fi
echo "convex-init: done"

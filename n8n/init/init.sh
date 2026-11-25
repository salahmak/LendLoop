#!/bin/sh
# Imports LendLoop's n8n credentials and workflows (fixed IDs), then publishes
# the workflows. Runs as a one-shot container on the same volume and
# encryption key as n8n, before n8n starts (KTD13).
set -eu
INIT=/repo-n8n/init
WORKFLOWS=/repo-n8n/workflows

# Credential IDs match the CRED_* constants in n8n/build-workflows.mjs.
# Credentials are filled in from env into a temporary file that n8n encrypts
# on import. The repo only holds the template.
creds=$(mktemp)
trap 'rm -f "$creds"' EXIT
node -e '
  const fs = require("fs");
  const text = fs.readFileSync(process.argv[1], "utf8").replace(/\$\{(\w+)\}/g, (_, name) => {
    if (!process.env[name]) throw new Error("n8n-init: " + name + " is not set");
    return process.env[name];
  });
  fs.writeFileSync(process.argv[2], text);
' "$INIT/credentials.template.json" "$creds"
n8n import:credentials --input="$creds"

n8n import:workflow --separate --input="$WORKFLOWS"
count=0
for file in "$WORKFLOWS"/*.json; do
  id=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).id)' "$file")
  n8n publish:workflow --id="$id"
  count=$((count + 1))
done
echo "n8n-init: imported credentials and published $count workflows"

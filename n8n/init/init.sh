#!/bin/sh
# Imports LendLoop's n8n workflows (with fixed IDs) and publishes them.
# Runs as a one-shot container on the same volume and encryption key as n8n.
set -eu
WORKFLOWS=/repo-n8n/workflows
count=$(find "$WORKFLOWS" -maxdepth 1 -name '*.json' | wc -l)
if [ "$count" -eq 0 ]; then
  echo "n8n-init: no workflows to import yet"
  exit 0
fi
n8n import:workflow --separate --input="$WORKFLOWS"
for file in "$WORKFLOWS"/*.json; do
  id=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).id)' "$file")
  n8n publish:workflow --id="$id"
done
echo "n8n-init: imported and published $count workflows"

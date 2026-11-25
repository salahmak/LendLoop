#!/bin/sh
# Writes .env.local so `npx convex dev` and `next dev` on the host talk to the
# compose Convex backend. Without it the Convex CLI silently creates a separate
# anonymous local deployment instead.
set -eu
key=$(docker run --rm -v lendloop_convex-keys:/keys alpine cat /keys/admin_key)
umask 077
printf 'CONVEX_SELF_HOSTED_URL=http://127.0.0.1:3210\nCONVEX_SELF_HOSTED_ADMIN_KEY=%s\nNEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210\n' "$key" > .env.local
echo "Wrote .env.local for the local Convex backend."

#!/bin/sh
# Run migrations before serving (single-instance deployments).
# With several API replicas, set RUN_MIGRATIONS=false and run `courtos migrate` once as a release step.
set -eu
# Render provides its public URL; use it for QR codes and links until a custom domain is set.
if [ -z "${PUBLIC_BASE_URL:-}" ] && [ -n "${RENDER_EXTERNAL_URL:-}" ]; then
  export PUBLIC_BASE_URL="$RENDER_EXTERNAL_URL"
fi
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  courtos migrate
  # New permissions (e.g. Money) must reach existing roles even after BOOTSTRAP_OWNER_PASSWORD is removed.
  courtos sync-rbac
fi
# First boot on a host without a shell (e.g. Render free): create the venue and the owner account once.
# Idempotent — an existing owner is left untouched. Remove BOOTSTRAP_OWNER_PASSWORD after the first sign-in.
if [ -n "${BOOTSTRAP_OWNER_EMAIL:-}" ] && [ -n "${BOOTSTRAP_OWNER_PASSWORD:-}" ]; then
  COURTOS_OWNER_PASSWORD="$BOOTSTRAP_OWNER_PASSWORD" courtos seed --owner-email "$BOOTSTRAP_OWNER_EMAIL"
fi
exec "$@"

#!/bin/sh
# Run migrations before serving (single-instance deployments).
# With several API replicas, set RUN_MIGRATIONS=false and run `courtos migrate` once as a release step.
set -eu
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  courtos migrate
fi
exec "$@"

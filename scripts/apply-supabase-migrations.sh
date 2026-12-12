#!/usr/bin/env bash
# Compatibility entry. Credentials stay in the environment, not in process arguments.
# Set MIGRATION_TARGET, SUPABASE_PROJECT_REF and SUPABASE_DB_URL explicitly.
# Writes also require CONFIRM_PROJECT_REF; bootstrap requires BOOTSTRAP_THROUGH.
set -euo pipefail
MODE="${1:-list}"
MIGRATION_DIR="${2:-backend/supabase}"
exec node scripts/migrate.mjs "$MODE" --transport postgres --directory "$MIGRATION_DIR" "${@:3}"

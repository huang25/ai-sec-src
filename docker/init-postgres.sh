#!/bin/sh
# PostgreSQL sources this script on a fresh volume. Keep shell state isolated.
(
  set -eu
  : "${PLATFORM_ADMIN_USERNAME:?Set PLATFORM_ADMIN_USERNAME}"
  : "${PLATFORM_ADMIN_PASSWORD:?Set PLATFORM_ADMIN_PASSWORD}"
  if [ "${#PLATFORM_ADMIN_PASSWORD}" -lt 12 ] || [ "${#PLATFORM_ADMIN_PASSWORD}" -gt 30 ]; then
    echo 'Platform administrator password must be 12 to 30 characters.' >&2
    exit 1
  fi
  psql -X --username "$POSTGRES_USER" --dbname postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE nest_admin;'
  psql -X --username "$POSTGRES_USER" --dbname nest_admin -v ON_ERROR_STOP=1 --single-transaction \
    -f /platform-sql/nest_admin-schema.sql -f /platform-sql/nest_admin-seed.sql -f /platform-sql/nest_admin-admin.sql
  psql -X --username "$POSTGRES_USER" --dbname newapi -v ON_ERROR_STOP=1 --single-transaction \
    -f /platform-sql/newapi-schema.sql -f /platform-sql/newapi-seed.sql
)

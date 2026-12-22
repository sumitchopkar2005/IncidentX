#!/bin/sh
set -eu

echo "[entrypoint] Applying database migrations..."
npx prisma migrate deploy

echo "[entrypoint] Initializing idempotent demonstration seed..."
node dist/prisma/seed.js

echo "[entrypoint] Starting IncidentX API and workers..."
exec node dist/src/server.js

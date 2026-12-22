#!/bin/sh
# Create the two buckets docs/03 § Services names. Idempotent.
set -e
until mc alias set local "http://minio:9000" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"; do
  echo "waiting for minio..."
  sleep 1
done
mc mb --ignore-existing local/chatninja-files
mc mb --ignore-existing local/chatninja-exports
echo "buckets ready"

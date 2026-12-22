#!/usr/bin/env bash
# Belt-and-braces gate after `docker compose up --wait`: compose healthchecks say a
# container is healthy, this says the service is actually usable from the host.
set -euo pipefail

MONGO_URI="${MONGODB_URI:-mongodb://localhost:27017/?replicaSet=rs0}"
REDIS_URL="${REDIS_URL:-redis://localhost:6379}"
DEADLINE=$((SECONDS + 120))

log() { printf '[wait-for-services] %s\n' "$1"; }

wait_for() {
  local name="$1" probe="$2"
  until eval "$probe" >/dev/null 2>&1; do
    if ((SECONDS > DEADLINE)); then
      log "timed out waiting for $name"
      exit 1
    fi
    sleep 1
  done
  log "$name ready"
}

# A writable primary, not merely a reachable mongod: transactions need the former.
wait_for "mongo (writable primary)" \
  "docker exec cn-ci-mongo mongosh --quiet --eval 'quit(db.hello().isWritablePrimary ? 0 : 1)' \
   || docker exec cn-mongo mongosh --quiet --eval 'quit(db.hello().isWritablePrimary ? 0 : 1)'"

wait_for "redis" "docker exec cn-ci-redis redis-cli ping || docker exec cn-redis redis-cli ping"
wait_for "qdrant" "curl -fsS http://localhost:6333/readyz"
wait_for "minio" "curl -fsS http://localhost:9000/minio/health/live"

log "all services ready (mongo=$MONGO_URI redis=$REDIS_URL)"

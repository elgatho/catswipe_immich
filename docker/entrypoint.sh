#!/bin/sh
set -eu
DATA_DIR="${DATA_DIR:-/data}"

# The container never runs as root, so it cannot fix ownership itself.
if [ ! -w "$DATA_DIR" ]; then
  echo "ERROR: $DATA_DIR is not writable by uid:gid $(id -u):$(id -g). On the host: chown -R $(id -u):$(id -g) <data folder>" >&2
  echo "BŁĄD: brak prawa zapisu do $DATA_DIR dla $(id -u):$(id -g). Na hoście: chown -R $(id -u):$(id -g) <folder danych>" >&2
  exit 1
fi

exec "$@"

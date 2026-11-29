#!/usr/bin/env bash
# Runs the measurement with the real Claude Code: A and B alternately, N repetitions (default 3).
#   bash bench/run_all.sh [N]
cd "$(dirname "$0")/.." || exit 1
N=${1:-3}
for i in $(seq 1 "$N"); do
  for c in A B; do
    echo "=== $c $i $(date +%H:%M:%S)"
    node bench/run.mjs "$c" "$i"
  done
done
echo "=== all done $(date +%H:%M:%S)"

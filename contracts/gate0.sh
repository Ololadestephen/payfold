#!/usr/bin/env bash
# Public RPC reads only. Forge executes all test calls in its local EVM.
set -euo pipefail
cd "$(dirname "$0")"

rpc=https://rpc.elysium.kinetiq.xyz
block=28273272
expected=0x34ef76d566e51edacbfc9b4dad7be3bae964ddde3d6f1f14c2349474da957a44
chain=$(cast chain-id --rpc-url "$rpc")
hash=$(cast block "$block" --field hash --rpc-url "$rpc")
printf 'Elysium chain %s, block %s, hash %s\n' "$chain" "$block" "$hash"
if [[ "$chain" != 99901 || "$hash" != "$expected" ]]; then
    echo "Unexpected Elysium snapshot. Stopping before fork." >&2
    exit 1
fi

forge test --fork-url "$rpc" --fork-block-number "$block" \
    --compute-units-per-second 80 --fork-retries 4 --fork-retry-backoff 2000 \
    --match-path 'test/Compute*.t.sol' -vv "$@"

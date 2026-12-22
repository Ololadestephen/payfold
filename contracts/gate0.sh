#!/usr/bin/env bash
# Public RPC reads only. Forge executes all test calls in its local EVM.
set -euo pipefail
cd "$(dirname "$0")"

block=28273272
expected=0x34ef76d566e51edacbfc9b4dad7be3bae964ddde3d6f1f14c2349474da957a44
case "${1:-all}" in
    all) suite='test/Compute*.t.sol' ;;
    settlement) suite='test/{ComputeIdentity,SettlementFork}.t.sol' ;;
    identity) suite='test/ComputeIdentity.t.sol' ;;
    lending)
        suite='test/LendingFork.t.sol'
        block=29326150
        expected=0xfefdbdbdecd916d476ddeb8c619abf0d2d16ac1fc14501d82b65e42ed79534ca
        ;;
    usdc)
        suite='test/UsdcRouteFork.t.sol'
        block=28803052
        expected=0xd20813ac15184481904956dd023926fcc30a67680e3e455c20f21a2153e07996
        ;;
    *) echo "Usage: $0 [identity|all|settlement|usdc|lending]" >&2; exit 2 ;;
esac
if (( $# > 1 )); then
    echo "Unexpected arguments" >&2
    exit 2
fi

rpc=https://rpc.elysium.kinetiq.xyz
chain=$(cast chain-id --rpc-url "$rpc")
hash=$(cast block "$block" --field hash --rpc-url "$rpc")
printf 'Elysium chain %s, block %s, hash %s\n' "$chain" "$block" "$hash"
if [[ "$chain" != 99901 || "$hash" != "$expected" ]]; then
    echo "Unexpected Elysium snapshot. Stopping before fork." >&2
    exit 1
fi

forge test --fork-url "$rpc" --fork-block-number "$block" \
    --compute-units-per-second 80 --fork-retries 4 --fork-retry-backoff 2000 \
    --no-cache --no-storage-caching --match-path "$suite" -vv

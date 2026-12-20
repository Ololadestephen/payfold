#!/usr/bin/env bash
# Offline checks for the launcher. Replace only its two external tools.
set -euo pipefail
cd "$(dirname "$0")/.."
export chain_result=99901
export hash_result=0x34ef76d566e51edacbfc9b4dad7be3bae964ddde3d6f1f14c2349474da957a44

cast() {
    case "$1" in
        chain-id) echo "$chain_result" ;;
        block) [[ "$2" == 28273272 ]] && echo "$hash_result" ;;
        *) return 9 ;;
    esac
}

forge() {
    echo "forge $*"
    return "${forge_status:-0}"
}
export -f cast forge

expect_stop() {
    local output
    if output=$(bash gate0.sh "$@" 2>&1) || [[ "$output" == *"forge "* ]]; then
        echo "Expected stop before Forge: $output" >&2
        exit 1
    fi
}

chain_result=1 expect_stop
hash_result=0xdead expect_stop
expect_stop --fork-url
expect_stop all --fork-block-number
output=$(bash gate0.sh settlement)
[[ "$output" == *'--match-path test/{ComputeIdentity,SettlementFork}.t.sol'* ]]
output=$(bash gate0.sh identity)
[[ "$output" == *'--match-path test/ComputeIdentity.t.sol'* ]]
output=$(bash gate0.sh)
[[ "$output" == *'--fork-block-number 28273272'* && "$output" == *'--match-path test/Compute*.t.sol'* ]]
if forge_status=7 bash gate0.sh >/dev/null; then
    echo "Forge failure should fail the launcher" >&2
    exit 1
fi
echo 'Launcher checks passed'

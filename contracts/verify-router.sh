#!/usr/bin/env bash
# Read Elysium state and simulate creation with eth_call.
set -euo pipefail

if [[ $# != 1 ]]; then
    echo "Usage: bash verify-router.sh <compiled UniversalRouter.json>" >&2
    exit 2
fi

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

bytecode=$(jq -er '.bytecode.object | select(test("^0x[0-9a-f]{52476}$"))' "$1") ||
    fail "Expected the Universal Router 2.1.2 Foundry creation artifact."

rpc=https://rpc.elysium.kinetiq.xyz
router=0xa13f7611115752deb2b13813bdde16a5073e4b45
tx_hash=0x73e48145f1764a76e4be4b2b04306e93c4744bda57d4515e17e1e1f378318f9f
deployment_hash=0x009ac24af752dc2a3a923d51371edb918a752b0189f2f5d3ffd60e08beb2bf71
parent_hash=0xa3eaf1f446bb3f901fe97ce74277255960a2cbfd8486b477dc059e16183edbce
initcode_hash=0x671141780239344d70783fdcb282cb6c34736e3628869d89901cd8f98d7b6c9b
runtime_hash=0x1a7af429c3883cbf53ec7e54fad35a99232faffe04505efb971a799a993ca6a8

[[ $(cast chain-id --rpc-url "$rpc") == 99901 ]] || fail "Unexpected Elysium chain ID."
[[ $(cast block 256482 --field hash --rpc-url "$rpc") == "$parent_hash" ]] ||
    fail "Unexpected deployment parent block."

receipt=$(cast rpc --rpc-url "$rpc" eth_getTransactionReceipt "$tx_hash")
jq -e --arg address "$router" --arg block "$deployment_hash" '
    .status == "0x1" and .contractAddress == $address and
    .blockHash == $block and .blockNumber == "0x3e9e3"
' <<< "$receipt" >/dev/null || fail "Unexpected router deployment receipt."

tx=$(cast rpc --rpc-url "$rpc" eth_getTransactionByHash "$tx_hash")
jq -e --arg block "$deployment_hash" '
    .to == null and .blockHash == $block and .nonce == "0x1d"
' <<< "$tx" >/dev/null || fail "Unexpected router deployment transaction."
sender=$(jq -er '.from | select(test("^0x[0-9a-f]{40}$"))' <<< "$tx")
input=$(jq -er '.input | select(test("^0x[0-9a-f]{53116}$"))' <<< "$tx")
[[ $(cast keccak "$input") == "$initcode_hash" && "$input" == "$bytecode"* ]] ||
    fail "Compiled creation code or recorded constructor input does not match."
[[ $(cast nonce "$sender" --block 256482 --rpc-url "$rpc") == 29 ]] ||
    fail "Unexpected creator nonce at the parent block."

create_call=$(jq -nc --arg from "$sender" --arg data "$input" '{from: $from, data: $data}')
replayed=$(cast rpc --rpc-url "$rpc" eth_call "$create_call" '"0x3e9e2"' | jq -er .)
deployed=$(cast code "$router" --block 256483 --rpc-url "$rpc")
[[ "$replayed" == "$deployed" && $(cast keccak "$replayed") == "$runtime_hash" ]] ||
    fail "Constructor simulation did not reproduce the pinned runtime."

printf 'Creation input matches Uniswap Universal Router 2.1.2 (%s).\n' "$initcode_hash"
printf 'Constructor output matches Elysium block 256483 byte for byte (%s).\n' "$runtime_hash"

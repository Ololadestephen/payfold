#!/usr/bin/env bash
# Offline regression for the public verifier's runtime comparison.
set -euo pipefail
cd "$(dirname "$0")/.."

artifact=$(mktemp)
trap 'rm -f "$artifact"' EXIT
creation=$(printf '0x%052476d' 0)
printf '{"bytecode":{"object":"%s"}}\n' "$creation" > "$artifact"
export creation

cast() {
    case "$1" in
        chain-id) echo 99901 ;;
        block) echo 0xa3eaf1f446bb3f901fe97ce74277255960a2cbfd8486b477dc059e16183edbce ;;
        nonce) echo 29 ;;
        code) echo 0x1234 ;;
        keccak)
            case "$2" in
                0x1234) echo 0x1a7af429c3883cbf53ec7e54fad35a99232faffe04505efb971a799a993ca6a8 ;;
                "$creation"*) echo 0x671141780239344d70783fdcb282cb6c34736e3628869d89901cd8f98d7b6c9b ;;
                *) return 9 ;;
            esac
            ;;
        rpc)
            case "$4" in
                eth_getTransactionReceipt)
                    echo '{"status":"0x1","contractAddress":"0xa13f7611115752deb2b13813bdde16a5073e4b45","blockHash":"0x009ac24af752dc2a3a923d51371edb918a752b0189f2f5d3ffd60e08beb2bf71","blockNumber":"0x3e9e3"}'
                    ;;
                eth_getTransactionByHash)
                    printf '{"to":null,"from":"0x2179a60856e37dfeaaca0ab043b931fe224b27b6","blockHash":"0x009ac24af752dc2a3a923d51371edb918a752b0189f2f5d3ffd60e08beb2bf71","nonce":"0x1d","input":"%s%0640d"}\n' "$creation" 0
                    ;;
                eth_call) printf '"%s"\n' "$replay_result" ;;
                *) return 9 ;;
            esac
            ;;
        *) return 9 ;;
    esac
}
export -f cast

replay_result=0x1234 bash verify-router.sh "$artifact" >/dev/null
if output=$(replay_result=0x5678 bash verify-router.sh "$artifact" 2>&1); then
    echo "A mismatched runtime passed verification." >&2
    exit 1
fi
[[ "$output" == *'Constructor simulation did not reproduce the pinned runtime.'* ]]
echo 'Router verifier rejected the mismatched constructor output'

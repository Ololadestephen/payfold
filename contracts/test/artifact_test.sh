#!/usr/bin/env bash
# Payfold review baseline. Foundry 1.5.1, solc and remappings in foundry.toml.
# Inspect any difference before updating these values. Creation code excludes constructor arguments.
set -euo pipefail
cd "$(dirname "$0")/.."

abi=$(forge inspect --offline Payfold abi --json)
bytecode=$(forge inspect --offline Payfold bytecode)
abi_hash=$(cast keccak "$abi")
creation_hash=$(cast keccak "$bytecode")
echo "ABI (Forge JSON without trailing newline): $abi_hash"
echo "Creation bytecode: $creation_hash"
if [[ "$abi_hash" != 0x971127060fe4efe487cff7e7b9615627d0150667221745b4a0f1784650497de4 ||
      "$creation_hash" != 0x5a056ce3381bbc6969c0fff63ee30f4d59d9cee3a5015993b1f2210295f889fd ]]; then
    echo "Settlement ABI or bytecode differs from the reviewed baseline. Check toolchain and source." >&2
    exit 1
fi

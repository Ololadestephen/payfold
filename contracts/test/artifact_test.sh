#!/usr/bin/env bash
# Gate 1 review baseline. Foundry 1.5.1, solc and remappings in foundry.toml.
# Inspect any difference before updating these values. Creation code excludes constructor arguments.
set -euo pipefail
cd "$(dirname "$0")/.."

abi=$(forge inspect --offline SplitSettlementV1 abi --json)
bytecode=$(forge inspect --offline SplitSettlementV1 bytecode)
abi_hash=$(cast keccak "$abi")
creation_hash=$(cast keccak "$bytecode")
echo "ABI (Forge JSON without trailing newline): $abi_hash"
echo "Creation bytecode: $creation_hash"
if [[ "$abi_hash" != 0x4c8f4809919436130560b92b3f9ce164eb378665f952a4d52dc4c57a7763c68f ||
      "$creation_hash" != 0x8034bc4785738bf4ec48944f85a0ef93b42c97b4931b4978dfc29a58e7ce46cb ]]; then
    echo "Settlement ABI or bytecode differs from the Gate 1 baseline. Check toolchain and source." >&2
    exit 1
fi

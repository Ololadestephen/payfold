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
if [[ "$abi_hash" != 0x0a48242f20b6f8675ca71e4f3923dd6e7e0c7ea1bd7425f53447bb40cb2e5efc ||
      "$creation_hash" != 0x1fa96362728e8090b5d6dae72d5a5d9db4b4406f44af9f91a93224be03db668b ]]; then
    echo "Settlement ABI or bytecode differs from the reviewed baseline. Check toolchain and source." >&2
    exit 1
fi

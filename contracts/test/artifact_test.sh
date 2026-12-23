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
if [[ "$abi_hash" != 0x77cf312d98ea5053b05227e47063c7ef45de8c58a8e50e0c74e23e4fe1c6a1ed ||
      "$creation_hash" != 0x34f6727e596ba80438b8852a1daaffcdc194a7abfec44e0af0f7b7e97cd4a1af ]]; then
    echo "Settlement ABI or bytecode differs from the reviewed baseline. Check toolchain and source." >&2
    exit 1
fi

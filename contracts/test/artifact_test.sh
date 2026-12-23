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
if [[ "$abi_hash" != 0x6d405aa8dbdea61b86576e9709ff0145ef3de4404dd1029faad43f103475236c ||
      "$creation_hash" != 0x1f41a3e6891411e3af58b072021431d94941e3e46455dc4e4e03779d8acce9aa ]]; then
    echo "Settlement ABI or bytecode differs from the reviewed baseline. Check toolchain and source." >&2
    exit 1
fi

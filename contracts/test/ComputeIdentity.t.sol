// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Beacon, ComputeFixture, Factory, Registry, Token} from "./ComputeFixture.sol";

contract ComputeIdentityTest is ComputeFixture {
    // https://composites.montramarkets.xyz/docs/addresses
    Registry constant REGISTRY = Registry(0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7);
    Factory constant FACTORY = Factory(0x8263E6DA770ee872c48A57E934Fc633f519205ab);
    address constant IMPLEMENTATION = 0x8a9a58A362e829E5fb4c2f6e206ae86093AcA5d5;
    Beacon constant BEACON = Beacon(0x659f40EFD07d70224B7Ac61E4721F6f3E11B625E);
    bytes32 constant BEACON_SLOT = bytes32(uint256(keccak256("eip1967.proxy.beacon")) - 1);

    function testFactoryAndClone() public view {
        require(
            address(REGISTRY).codehash == 0xb74617829f4458f3229b6d49d92c4eb3863905aeb46df139c4c8d2fb8819163b,
            "registry code"
        );
        require(REGISTRY.get("compositeFactory") == address(FACTORY), "registry entry");
        require(
            address(FACTORY).codehash == 0x2838f71d9da34617ef2654f038f04bdcd519127e6d984f559be4c42c94f17247,
            "factory code"
        );
        require(FACTORY.isComposite(address(COMPUTE)) && FACTORY.indexOf(address(COMPUTE)) == 4, "membership");
        require(COMPUTE.factory() == address(FACTORY), "clone factory");
        require(FACTORY.implementation() == IMPLEMENTATION, "implementation");
        require(
            IMPLEMENTATION.codehash == 0x6023346f7b47727f5109add14f2021bf4a361e25295f0f2e5ca15e69cf56a437,
            "implementation code"
        );
        bytes memory runtime =
            abi.encodePacked(hex"363d3d373d3d3d363d73", IMPLEMENTATION, hex"5af43d82803e903d91602b57fd5bf3");
        require(address(COMPUTE).codehash == keccak256(runtime), "EIP-1167 target");
    }

    function testOrderedAssetsAndPreview() public view {
        require(keccak256(bytes(COMPUTE.name())) == keccak256("Compute"), "name");
        require(COMPUTE.decimals() == 18 && COMPUTE.claimMask() == 0, "units or rewards");
        require(COMPUTE.totalSupply() == 136484747944880818355, "supply");
        address[] memory assets = COMPUTE.assets();
        uint256[] memory amounts = COMPUTE.previewRedeem(SHARE);
        require(assets.length == 4 && amounts.length == 4, "vector lengths");
        string[4] memory symbols = ["wNVDAx", "EQANT", "EQSPCX", "EQMU"];
        for (uint256 i; i < 4; ++i) {
            require(assets[i] == expectedAssets()[i], "asset order");
            Token token = Token(assets[i]);
            require(keccak256(bytes(token.symbol())) == keccak256(bytes(symbols[i])), "symbol");
            require(token.decimals() == (i == 0 ? 18 : 8), "decimals");
            require(amounts[i] == expectedPreview()[i], "preview");
        }
    }

    function testConstituentUpgradeSurface() public view {
        for (uint256 i; i < 4; ++i) {
            address asset = expectedAssets()[i];
            require(asset.codehash == 0x487e3e7ba0f6ef76ccd39c373954f0edcdfe15c8817bdca4ef73f6df3963e694, "proxy code");
            require(VM.load(asset, BEACON_SLOT) == bytes32(uint256(uint160(address(BEACON)))), "beacon slot");
        }
        require(
            address(BEACON).codehash == 0xc56839de3666971ce2ca986d3b5b7e43baf1049b79e51d5180bad2ff542afc3c,
            "beacon code"
        );
        require(BEACON.owner() == 0xce4Ceced412aA9359840C7D52bbD99827a5d42b9, "beacon owner");
        address logic = BEACON.implementation();
        require(logic == 0xbD080eeF044a3E6226757487C5cef33568AfEfD6, "bridge implementation");
        require(logic.codehash == 0xec38c2f07c2af086825cdfc7baa4d23d57fc0e802fca6b56073ecd8d87a56acd, "bridge code");
    }
}

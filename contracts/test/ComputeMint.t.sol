// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {ComputeFixture, Token} from "./ComputeFixture.sol";

contract ComputeMintTest is ComputeFixture {
    // Fund a fresh mint exclusively from a local redemption. Use half a share
    // because redeem rounds down and mint rounds up independently on every leg.
    function testMintFromRedeemedAssets() public {
        uint256[] memory minimums = COMPUTE.previewRedeem(SHARE);
        VM.prank(HOLDER);
        uint256[] memory redeemed = COMPUTE.redeem(SHARE, address(this), 0, minimums);
        uint256 shares = SHARE / 2;
        uint256[] memory ceilings = COMPUTE.previewMint(shares);
        require(ceilings.length == 4 && redeemed.length == 4, "asset count");
        address[4] memory assets = expectedAssets();
        for (uint256 i; i < 4; ++i) {
            Token token = Token(assets[i]);
            require(token.balanceOf(address(this)) == redeemed[i], "funding");
            require(ceilings[i] > 0 && ceilings[i] <= redeemed[i], "unfunded mint");
            require(token.approve(address(COMPUTE), ceilings[i]), "approval");
            require(token.allowance(address(this), address(COMPUTE)) == ceilings[i], "mint allowance");
        }

        uint256 supply = COMPUTE.totalSupply();
        uint256 balance = COMPUTE.balanceOf(address(this));
        uint256[] memory spent = COMPUTE.mint(shares, address(this), ceilings);
        require(COMPUTE.balanceOf(address(this)) == balance + shares, "mint credit");
        require(COMPUTE.totalSupply() == supply + shares, "mint supply");
        require(spent.length == 4, "input count");
        for (uint256 i; i < 4; ++i) {
            Token token = Token(assets[i]);
            require(spent[i] == ceilings[i], "mint input");
            require(token.balanceOf(address(this)) == redeemed[i] - spent[i], "asset debit");
            require(token.allowance(address(this), address(COMPUTE)) == 0, "residual allowance");
        }
    }
}

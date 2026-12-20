// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Composite, ComputeFixture, Token} from "./ComputeFixture.sol";

contract ComputeRedemptionTest is ComputeFixture {
    // Existing holder from Montra's public holders API. Only impersonated in Forge.
    address constant HOLDER = 0x545cdEDE2D7793A88a9D0f2818C01398aa1DFbfF;
    address constant RECIPIENT = address(0xCAFE);
    uint256 constant HOLDER_SHARES = 2264515936767817698;

    struct Snapshot {
        uint256 holder;
        uint256 harness;
        uint256 supply;
        uint256 allowance;
        uint256[4] backing;
        uint256[4] credits;
    }

    event log_named_uint(string label, uint256 value);

    function approveShare() internal {
        require(COMPUTE.balanceOf(HOLDER) == HOLDER_SHARES, "fixture balance");
        require(COMPUTE.allowance(HOLDER, address(this)) == 0, "fixture allowance");
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(this), SHARE), "approve");
        require(COMPUTE.allowance(HOLDER, address(this)) == SHARE, "exact approval");
    }

    function snapshot() internal view returns (Snapshot memory state) {
        state.holder = COMPUTE.balanceOf(HOLDER);
        state.harness = COMPUTE.balanceOf(address(this));
        state.supply = COMPUTE.totalSupply();
        state.allowance = COMPUTE.allowance(HOLDER, address(this));
        for (uint256 i; i < 4; ++i) {
            Token asset = Token(expectedAssets()[i]);
            state.backing[i] = asset.balanceOf(address(COMPUTE));
            state.credits[i] = asset.balanceOf(RECIPIENT);
        }
    }

    // A separate call frame lets the test verify rollback of the pull and redeem together.
    // This is a test harness only. No Payfold deployment or invoice state exists.
    function pullAndRedeem(uint256[] calldata floors) external returns (uint256[] memory) {
        require(msg.sender == address(this), "test only");
        uint256 opening = COMPUTE.balanceOf(address(this));
        require(COMPUTE.transferFrom(HOLDER, address(this), SHARE), "pull");
        require(COMPUTE.balanceOf(address(this)) == opening + SHARE, "short pull");
        return COMPUTE.redeem(SHARE, RECIPIENT, 0, floors);
    }

    function testExactMinimumDirectCredit() public {
        approveShare();
        uint256[] memory floors = COMPUTE.previewRedeem(SHARE);
        Snapshot memory beforeState = snapshot();
        uint256 gasBefore = gasleft();
        uint256[] memory paid = this.pullAndRedeem(floors);
        emit log_named_uint("Warm harness pull and redeem gas", gasBefore - gasleft());
        Snapshot memory afterState = snapshot();

        require(beforeState.holder - afterState.holder == SHARE, "holder debit");
        require(beforeState.supply - afterState.supply == SHARE, "burn");
        require(afterState.harness == beforeState.harness, "share residue");
        require(afterState.allowance == 0, "unspent allowance");
        require(paid.length == 4 && floors.length == 4, "output count");
        emit log_named_uint("Holder shares before", beforeState.holder);
        emit log_named_uint("Holder shares after", afterState.holder);
        for (uint256 i; i < 4; ++i) {
            require(floors[i] == expectedPreview()[i] && paid[i] == floors[i], "exact redemption");
            require(beforeState.backing[i] - afterState.backing[i] == paid[i], "basket debit");
            require(afterState.credits[i] - beforeState.credits[i] == paid[i], "recipient credit");
            emit log_named_uint("Asset index", i);
            emit log_named_uint("Recipient before", beforeState.credits[i]);
            emit log_named_uint("Recipient after", afterState.credits[i]);
        }
    }

    function testLastLegBelowMinimumRollsBackPullAndBurn() public {
        approveShare();
        uint256[] memory floors = COMPUTE.previewRedeem(SHARE);
        uint256 expected = expectedPreview()[3];
        floors[3] = expected + 1;
        Snapshot memory beforeState = snapshot();
        VM.expectRevert(abi.encodeWithSelector(Composite.UnderMin.selector, expectedAssets()[3], expected, floors[3]));
        this.pullAndRedeem(floors);
        Snapshot memory afterState = snapshot();
        require(keccak256(abi.encode(beforeState)) == keccak256(abi.encode(afterState)), "incomplete rollback");
        emit log_named_uint("Allowance after revert", afterState.allowance);
    }
}

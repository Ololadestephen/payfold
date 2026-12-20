// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {SplitSettlementV1 as S} from "../src/SplitSettlementV1.sol";
import {SettlementFixture, MockComposite, MockAsset, MockFactory} from "./SettlementFixture.sol";

enum Fault {
    None,
    LowerOutput,
    ShortCredit,
    ShortReport,
    LongReport,
    WrongLength,
    Residue,
    ExcessDebit,
    ShortTransfer,
    FalseReturn,
    Callback
}

/// Local test double. Deliberately ignores floors so Payfold must check actual credits.
contract FaultyComposite is MockComposite {
    Fault private failure;
    bytes private callback;

    function setFault(Fault kind, bytes memory data) external {
        failure = kind;
        callback = data;
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (failure == Fault.FalseReturn) return false;
        bool ok = super.transferFrom(from, to, amount);
        if (failure == Fault.ExcessDebit) _burn(from, 1);
        if (failure == Fault.ShortTransfer) _burn(to, 1);
        if (failure == Fault.Callback) {
            (bool success, bytes memory reason) = msg.sender.call(callback);
            require(
                !success
                    && keccak256(reason)
                        == keccak256(
                            abi.encodeWithSelector(ReentrancyGuardTransient.ReentrancyGuardReentrantCall.selector)
                        ),
                "wrong callback outcome"
            );
            revert CallbackRejected();
        }
        return ok;
    }

    error CallbackRejected();

    function redeem(uint256 shares, address to, uint256, uint256[] calldata)
        external
        override
        returns (uint256[] memory amounts)
    {
        _burn(msg.sender, failure == Fault.Residue ? shares - 1 : shares);
        amounts = new uint256[](legs.length);
        for (uint256 i; i < legs.length; ++i) {
            bool reduced = failure == Fault.ShortCredit || failure == Fault.LowerOutput;
            uint256 credit = reduced && i == 1 ? shares - 1 : shares;
            MockAsset(legs[i]).mint(to, credit);
            amounts[i] = failure == Fault.LowerOutput ? credit : shares;
        }
        if (failure == Fault.ShortReport) --amounts[1];
        if (failure == Fault.LongReport) ++amounts[1];
        if (failure == Fault.WrongLength) return new uint256[](1);
    }
}

contract DeliveryChecksTest is SettlementFixture {
    uint256 private sharesId;
    uint256 private assetsId;

    function setUp() public override {
        issuer = new MockFactory(address(new FaultyComposite()));
        basket = issuer.create(newLegs(2));
        app = new S(address(issuer), singleton(address(basket)));
        basket.fund(PAYER, 101);
        basket.fund(address(app), 7);
        VM.prank(PAYER);
        require(basket.approve(address(app), 100));
        sharesId = app.createInvoice(terms(0, 1));
        S.InvoiceTerms memory request = terms(1, 2);
        request.minimumOut[1] = 98;
        assetsId = app.createInvoice(request);
    }

    function testSuccessfulSimulationCannotBypassLaterFloorFailure() public {
        uint256 id = app.createInvoice(terms(1, 3));
        uint256 snapshot = VM.snapshotState();
        VM.prank(PAYER);
        app.pay(id);
        require(app.getInvoice(id).status == S.Status.Paid);
        require(VM.revertToState(snapshot));
        VM.roll(block.number + 1);
        // The basket now reports and delivers 99. The agreed minimum is still 100.
        checkFailure(id, Fault.LowerOutput, abi.encodeWithSelector(S.PayoutBelowMinimum.selector, 1, 100, 99));
        require(app.getInvoice(id).terms.minimumOut[1] == 100);
    }

    function testShortCreditComparedToFloorAndReturnIndependently() public {
        uint256 strictId = app.createInvoice(terms(1, 3));
        checkFailure(strictId, Fault.ShortCredit, abi.encodeWithSelector(S.PayoutBelowMinimum.selector, 1, 100, 99));
        checkFailure(assetsId, Fault.ShortCredit, abi.encodeWithSelector(S.RedemptionResultMismatch.selector, 1));
    }

    function testMalformedAndInaccurateReturns() public {
        bytes memory mismatch = abi.encodeWithSelector(S.RedemptionResultMismatch.selector, 1);
        checkFailure(assetsId, Fault.LongReport, mismatch);
        checkFailure(assetsId, Fault.ShortReport, mismatch);
        checkFailure(assetsId, Fault.WrongLength, abi.encodeWithSelector(S.RedemptionLengthMismatch.selector, 2, 1));
        checkFailure(assetsId, Fault.Residue, abi.encodeWithSelector(S.ShareResidue.selector));
    }

    function testExactDebitsAndSafeTransfers() public {
        for (uint256 id = sharesId; id <= assetsId; ++id) {
            bytes memory mismatch = abi.encodeWithSelector(S.ShareAmountMismatch.selector);
            checkFailure(id, Fault.ExcessDebit, mismatch);
            checkFailure(id, Fault.ShortTransfer, mismatch);
            checkFailure(
                id,
                Fault.FalseReturn,
                abi.encodeWithSelector(SafeERC20.SafeERC20FailedOperation.selector, address(basket))
            );
        }
    }

    function testAllMutatingEntryPointsRejectCallbacks() public {
        S.InvoiceTerms memory next = terms(0, 3);
        checkCallback(abi.encodeCall(S.createInvoice, (next)));
        checkCallback(abi.encodeCall(S.cancelInvoice, (sharesId)));
        checkCallback(abi.encodeCall(S.replaceInvoice, (sharesId, next)));
        checkCallback(abi.encodeCall(S.pay, (sharesId)));
        require(app.invoiceIdFor(address(basket), next.clientRef) == 0);
    }

    function checkCallback(bytes memory data) private {
        FaultyComposite(address(basket)).setFault(Fault.Callback, data);
        assertRollback(assetsId, abi.encodeWithSelector(FaultyComposite.CallbackRejected.selector));
    }

    function checkFailure(uint256 id, Fault kind, bytes memory reason) private {
        FaultyComposite(address(basket)).setFault(kind, "");
        assertRollback(id, reason);
    }

    function assertRollback(uint256 id, bytes memory reason) private {
        VM.expectRevert(reason);
        VM.prank(PAYER);
        app.pay(id);
        S.Invoice memory invoice = app.getInvoice(id);
        require(invoice.status == S.Status.Open && invoice.paidBy == address(0) && invoice.settlementBlock == 0);
        require(basket.balanceOf(PAYER) == 101 && basket.allowance(PAYER, address(app)) == 100);
        require(basket.balanceOf(address(app)) == 7 && basket.balanceOf(address(this)) == 0);
        address[] memory legs = basket.assets();
        for (uint256 i; i < legs.length; ++i) {
            require(MockAsset(legs[i]).balanceOf(address(this)) == 0);
        }
    }
}

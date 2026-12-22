// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Payfold as S} from "../src/Payfold.sol";
import {SettlementFixture, MockAsset} from "./SettlementFixture.sol";

contract InvoiceBatchTest is SettlementFixture {
    function approve(uint256 value) private {
        VM.prank(PAYER);
        require(basket.approve(address(app), value));
    }

    function pay(uint256[] memory ids, uint256 total) private {
        VM.prank(PAYER);
        app.payBatch(ids, total);
    }

    function pair() private returns (uint256[] memory ids) {
        ids = new uint256[](2);
        ids[0] = app.createInvoice(terms(0, 1));
        ids[1] = app.createInvoice(terms(1, 2));
    }

    function testMixedRecipientsAndModes() public {
        uint256[] memory ids = new uint256[](12);
        for (uint256 i; i < ids.length; ++i) {
            S.InvoiceTerms memory t = terms(uint8(i % 2), i + 1);
            t.expectedPayer = PAYER;
            VM.prank(address(uint160(1000 + i)));
            ids[i] = app.createInvoice(t);
        }
        approve(1200);
        pay(ids, 1200);
        require(basket.balanceOf(PAYER) == 1e24 - 1200);
        require(basket.allowance(PAYER, address(app)) == 0 && basket.balanceOf(address(app)) == 0);
        for (uint256 i; i < ids.length; ++i) {
            S.Invoice memory result = app.getInvoice(ids[i]);
            require(result.status == S.Status.Paid && result.paidBy == PAYER);
            require(basket.balanceOf(result.recipient) == (i % 2 == 0 ? 100 : 0));
            address[] memory legs = basket.assets();
            for (uint256 j; j < legs.length; ++j) {
                require(MockAsset(legs[j]).balanceOf(result.recipient) == (i % 2 == 1 ? 100 : 0));
            }
        }
        VM.expectRevert(S.InvoiceNotOpen.selector);
        pay(ids, 1200);
    }

    function testInvalidBatchShape() public {
        uint256[] memory ids = pair();
        VM.expectRevert(S.InvalidBatchSize.selector);
        pay(new uint256[](1), 100);
        VM.expectRevert(S.InvalidBatchSize.selector);
        pay(new uint256[](13), 1300);
        ids[1] = ids[0];
        VM.expectRevert(S.UnorderedInvoiceIds.selector);
        pay(ids, 200);
        ids[0] = 2;
        VM.expectRevert(S.UnorderedInvoiceIds.selector);
        pay(ids, 200);
    }

    function testOnlyReviewedTotalAndExactAllowance() public {
        uint256[] memory ids = pair();
        approve(200);
        VM.expectRevert(S.BatchTotalMismatch.selector);
        pay(ids, 201);
        approve(199);
        VM.expectRevert(S.BatchAllowanceMismatch.selector);
        pay(ids, 200);
        approve(type(uint256).max);
        VM.expectRevert(S.BatchAllowanceMismatch.selector);
        pay(ids, 200);
        app.cancelInvoice(ids[1]);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        pay(ids, 200);
        require(app.getInvoice(ids[0]).status == S.Status.Open);
    }

    function testLateFailureRollsBackAllTransfersAndApprovalSpend() public {
        uint256[] memory ids = new uint256[](2);
        ids[0] = app.createInvoice(terms(0, 1));
        S.InvoiceTerms memory t = terms(1, 2);
        t.minimumOut[1]++;
        ids[1] = app.createInvoice(t);
        approve(200);
        VM.expectRevert(abi.encodeWithSignature("Error(string)", "below floor"));
        pay(ids, 200);
        require(basket.balanceOf(PAYER) == 1e24 && basket.balanceOf(address(this)) == 0);
        require(basket.allowance(PAYER, address(app)) == 200);
        require(app.getInvoice(ids[0]).status == S.Status.Open && app.getInvoice(ids[1]).status == S.Status.Open);
        require(MockAsset(basket.assets()[0]).balanceOf(address(this)) == 0);
    }
}

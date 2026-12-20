// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {SplitSettlementV1 as S} from "../src/SplitSettlementV1.sol";
import {SettlementFixture} from "./SettlementFixture.sol";

contract InvoiceLifecycleTest is SettlementFixture {
    function testFuzzReadback(uint256 amount, bytes32 ref, bool underlying) public {
        S.InvoiceTerms memory t = terms(underlying ? 1 : 0, 1);
        t.shares = amount == 0 ? 1 : amount;
        t.clientRef = ref == 0 ? bytes32(uint256(1)) : ref;
        t.expectedPayer = PAYER;
        uint256 id = app.createInvoice(t);
        S.Invoice memory invoice = app.getInvoice(id);
        require(id == 1 && app.invoiceIdFor(address(this), t.clientRef) == id);
        require(invoice.recipient == address(this) && invoice.status == S.Status.Open);
        require(keccak256(abi.encode(invoice.terms)) == keccak256(abi.encode(t)));
        require(invoice.assets.length == t.minimumOut.length);
        if (underlying) require(keccak256(abi.encode(invoice.assets)) == keccak256(abi.encode(basket.assets())));
        require(basket.balanceOf(PAYER) == 1e24 && basket.balanceOf(address(app)) == 0);
    }

    function testValidationDoesNotAllocateIds() public {
        S.InvoiceTerms memory t = terms(1, 1);
        t.composite = address(this);
        reject(t, S.UnsupportedComposite.selector);
        t.composite = address(basket);
        t.shares = 0;
        reject(t, S.InvalidShareAmount.selector);
        t.shares = 1;
        t.mode = 2;
        reject(t, S.InvalidMode.selector);
        t.mode = 0;
        reject(t, S.InvalidMinimums.selector);
        t.mode = 1;
        t.minimumOut[1] = 0;
        reject(t, S.InvalidMinimums.selector);
        t.minimumOut = new uint256[](1);
        reject(t, S.InvalidMinimums.selector);
        t = terms(0, 0);
        reject(t, S.InvalidClientRef.selector);
        t.clientRef = bytes32(uint256(1));
        t.expectedPayer = address(this);
        reject(t, S.SelfPayment.selector);
        t.expectedPayer = address(0);
        t.expiresAt = uint64(block.timestamp);
        reject(t, S.InvalidExpiry.selector);
        t.expiresAt += 30 days + 1;
        reject(t, S.InvalidExpiry.selector);
        --t.expiresAt;
        require(app.createInvoice(t) == 1);
    }

    function reject(S.InvoiceTerms memory t, bytes4 reason) private {
        VM.expectRevert(reason);
        app.createInvoice(t);
        require(app.invoiceIdFor(address(this), t.clientRef) == 0);
    }

    function testReplacementLinksAndEventOrder() public {
        S.InvoiceTerms memory first = terms(1, 1);
        uint256 id = app.createInvoice(first);
        S.InvoiceTerms memory next = terms(0, 2);
        VM.expectEmit(address(app));
        emit S.InvoiceCreated(2, address(this), address(basket), next.clientRef, 0, 100, next.expiresAt, address(0));
        VM.expectEmit(address(app));
        emit S.InvoiceReplaced(id, 2, address(this));
        uint256 successor = app.replaceInvoice(id, next);
        S.Invoice memory old = app.getInvoice(id);
        require(old.status == S.Status.Replaced && old.successor == successor);
        require(keccak256(abi.encode(old.terms)) == keccak256(abi.encode(first)));
        S.Invoice memory fresh = app.getInvoice(successor);
        require(fresh.predecessor == id && fresh.recipient == old.recipient && fresh.status == S.Status.Open);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        app.replaceInvoice(id, next);
        VM.expectRevert(S.DuplicateClientRef.selector);
        app.createInvoice(first);
        require(basket.balanceOf(PAYER) == 1e24 && basket.allowance(PAYER, address(app)) == 0);
    }

    function testInvalidReplacementPreservesOriginal() public {
        S.InvoiceTerms memory first = terms(0, 1);
        uint256 id = app.createInvoice(first);
        VM.expectRevert(S.DuplicateClientRef.selector);
        app.replaceInvoice(id, first);
        S.InvoiceTerms memory next = terms(1, 2);
        next.expectedPayer = address(this);
        VM.expectRevert(S.SelfPayment.selector);
        app.replaceInvoice(id, next);
        VM.prank(PAYER);
        VM.expectRevert(S.UnauthorizedRecipient.selector);
        app.replaceInvoice(id, next);
        require(app.getInvoice(id).status == S.Status.Open && app.getInvoice(id).successor == 0);
        require(app.invoiceIdFor(address(this), next.clientRef) == 0);
    }

    function testCancellationAndReferenceScope() public {
        S.InvoiceTerms memory t = terms(0, 1);
        uint256 id = app.createInvoice(t);
        VM.prank(PAYER);
        VM.expectRevert(S.UnauthorizedRecipient.selector);
        app.cancelInvoice(id);
        VM.expectEmit(address(app));
        emit S.InvoiceCanceled(id, address(this));
        app.cancelInvoice(id);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        app.cancelInvoice(id);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        app.replaceInvoice(id, t);
        VM.expectRevert(S.DuplicateClientRef.selector);
        app.createInvoice(t);
        VM.prank(PAYER);
        require(app.createInvoice(t) == 2);
        VM.warp(t.expiresAt);
        require(app.getInvoice(id).status == S.Status.Canceled);
        require(app.getInvoice(2).status == S.Status.Expired);
        VM.expectRevert(S.InvoiceExpired.selector);
        app.cancelInvoice(2);
        VM.expectRevert(S.InvoiceExpired.selector);
        app.replaceInvoice(2, t);
        VM.expectRevert(S.InvoiceNotFound.selector);
        app.getInvoice(0);
    }
}

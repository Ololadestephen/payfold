// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Payfold as S} from "../src/Payfold.sol";
import {SettlementFixture, MockAsset} from "./SettlementFixture.sol";

contract InvoicePaymentTest is SettlementFixture {
    function approve(uint256 amount) internal {
        VM.prank(PAYER);
        require(basket.approve(address(app), amount));
    }

    function testFuzzExactReceipt(uint80 seed, bool underlying) public {
        uint256 amount = uint256(seed) % 1e24 + 1;
        S.InvoiceTerms memory t = terms(underlying ? 1 : 0, 1);
        t.shares = amount;
        address[] memory assets = underlying ? basket.assets() : singleton(address(basket));
        uint256[] memory outputs = new uint256[](assets.length);
        for (uint256 i; i < assets.length; ++i) {
            outputs[i] = amount;
            if (underlying) {
                t.minimumOut[i] = amount - amount / 100;
                MockAsset(assets[i]).mint(address(this), 17);
            }
        }
        basket.fund(address(app), 23);
        uint256 id = app.createInvoice(t);
        approve(amount);
        VM.roll(42);
        VM.warp(t.expiresAt - 1);
        VM.expectEmit(address(app));
        emit S.InvoicePaid(id, PAYER, address(this), t.mode, amount, assets, outputs);
        VM.prank(PAYER);
        app.pay(id);
        VM.warp(t.expiresAt);
        S.Invoice memory result = app.getInvoice(id);
        require(result.status == S.Status.Paid && result.paidBy == PAYER && result.settlementBlock == 42);
        require(basket.balanceOf(PAYER) == 1e24 - amount && basket.allowance(PAYER, address(app)) == 0);
        require(basket.balanceOf(address(app)) == 23 && basket.balanceOf(address(this)) == (underlying ? 0 : amount));
        if (underlying) {
            for (uint256 i; i < assets.length; ++i) {
                require(MockAsset(assets[i]).balanceOf(address(this)) == 17 + amount);
            }
        }
    }

    function testBothModesRejectSelfPaymentAndWrongPayer() public {
        for (uint8 mode; mode < 2; ++mode) {
            S.InvoiceTerms memory t = terms(mode, mode + 1);
            t.expectedPayer = PAYER;
            uint256 id = app.createInvoice(t);
            VM.expectRevert(S.SelfPayment.selector);
            app.pay(id);
            VM.prank(address(0xBAD));
            VM.expectRevert(S.UnexpectedPayer.selector);
            app.pay(id);
            require(app.getInvoice(id).status == S.Status.Open);
        }
    }

    function testInsufficientFundsAndApprovalRollBack() public {
        uint256 id = app.createInvoice(terms(0, 1));
        approve(99);
        VM.expectRevert(S.InvoiceAllowanceMismatch.selector);
        VM.prank(PAYER);
        app.pay(id);
        address empty = address(0xBAD);
        VM.prank(empty);
        require(basket.approve(address(app), 100));
        VM.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, empty, 0, 100));
        VM.prank(empty);
        app.pay(id);
        require(basket.allowance(empty, address(app)) == 100 && app.getInvoice(id).status == S.Status.Open);
    }

    function testExactAllowanceRequiredForBothModesAndGasGifts() public {
        address alice = address(0xA11CE);
        uint256 sharesId = app.createInvoice(terms(0, 11));
        uint256 underlyingId = app.createInvoice(terms(1, 12));
        VM.prank(alice);
        uint256 sharesGasId = app.createInvoice(terms(0, 13));
        VM.prank(alice);
        uint256 underlyingGasId = app.createInvoice(terms(1, 14));
        (bool dealt,) = address(VM).call(abi.encodeWithSignature("deal(address,uint256)", PAYER, 1 ether));
        require(dealt);

        uint256[3] memory badAllowances = [uint256(99), uint256(101), type(uint256).max];
        for (uint256 i; i < badAllowances.length; ++i) {
            uint256 bad = badAllowances[i];
            approve(bad);
            VM.expectRevert(S.InvoiceAllowanceMismatch.selector);
            VM.prank(PAYER);
            app.pay(sharesId);
            VM.expectRevert(S.InvoiceAllowanceMismatch.selector);
            VM.prank(PAYER);
            app.pay(underlyingId);
            VM.expectRevert(S.InvoiceAllowanceMismatch.selector);
            VM.prank(PAYER);
            app.payWithGas{value: 0.01 ether}(sharesGasId, 0.01 ether);
            VM.expectRevert(S.InvoiceAllowanceMismatch.selector);
            VM.prank(PAYER);
            app.payWithGas{value: 0.01 ether}(underlyingGasId, 0.01 ether);
            require(basket.allowance(PAYER, address(app)) == bad);
            require(PAYER.balance == 1 ether && alice.balance == 0 && address(app).balance == 0);
        }

        // Revoking and setting exact allowance succeeds cleanly with zero leftover allowance across all four paths.
        approve(0);
        approve(100);
        VM.prank(PAYER);
        app.pay(sharesId);
        require(basket.allowance(PAYER, address(app)) == 0);

        approve(100);
        VM.prank(PAYER);
        app.pay(underlyingId);
        require(basket.allowance(PAYER, address(app)) == 0);

        approve(100);
        VM.prank(PAYER);
        app.payWithGas{value: 0.01 ether}(sharesGasId, 0.01 ether);
        require(basket.allowance(PAYER, address(app)) == 0 && alice.balance == 0.01 ether && address(app).balance == 0);

        approve(100);
        VM.prank(PAYER);
        app.payWithGas{value: 0.01 ether}(underlyingGasId, 0.01 ether);
        require(basket.allowance(PAYER, address(app)) == 0 && alice.balance == 0.02 ether && address(app).balance == 0);
    }

    function testExactBalanceAndPermanentReferenceAfterPaymentOrExpiry() public {
        S.InvoiceTerms memory full = terms(0, 1);
        full.shares = basket.balanceOf(PAYER);
        uint256 id = app.createInvoice(full);
        approve(full.shares);
        VM.prank(PAYER);
        app.pay(id);
        require(basket.balanceOf(PAYER) == 0 && basket.balanceOf(address(this)) == full.shares);
        VM.expectRevert(S.DuplicateClientRef.selector);
        app.createInvoice(full);

        S.InvoiceTerms memory expired = terms(1, 2);
        app.createInvoice(expired);
        VM.warp(expired.expiresAt);
        expired.expiresAt += 1 days;
        VM.expectRevert(S.DuplicateClientRef.selector);
        app.createInvoice(expired);
    }

    function testPayWinsRace() public {
        uint256 id = app.createInvoice(terms(0, 1));
        approve(100);
        VM.prank(PAYER);
        app.pay(id);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        app.pay(id);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        app.cancelInvoice(id);
        VM.expectRevert(S.InvoiceNotOpen.selector);
        app.replaceInvoice(id, terms(1, 2));
        require(app.invoiceIdFor(address(this), bytes32(uint256(2))) == 0);
    }

    function testRetiredAndExpiredInvoicesCannotSpendAllowance() public {
        uint256 id = app.createInvoice(terms(0, 1));
        approve(100);
        uint256 next = app.replaceInvoice(id, terms(1, 2));
        app.cancelInvoice(next);
        S.InvoiceTerms memory t = terms(0, 3);
        uint256 expiring = app.createInvoice(t);
        VM.warp(t.expiresAt);
        rejectedPayment(id, S.InvoiceNotOpen.selector);
        rejectedPayment(next, S.InvoiceNotOpen.selector);
        rejectedPayment(expiring, S.InvoiceExpired.selector);
        rejectedPayment(0, S.InvoiceNotFound.selector);
        VM.warp(t.expiresAt + 1);
        rejectedPayment(expiring, S.InvoiceExpired.selector);
        require(basket.allowance(PAYER, address(app)) == 100 && basket.balanceOf(PAYER) == 1e24);
    }

    function rejectedPayment(uint256 id, bytes4 reason) private {
        VM.expectRevert(reason);
        VM.prank(PAYER);
        app.pay(id);
    }
}

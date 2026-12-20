// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SplitSettlementV1 as S} from "../src/SplitSettlementV1.sol";
import {SettlementFixture} from "./SettlementFixture.sol";

/// Random actions run against a separate model built from the submitted terms.
/// An unexpected revert in an action fails the campaign (see foundry.toml).
contract InvoiceInvariantTest is SettlementFixture {
    struct FuzzSelector {
        address addr;
        bytes4[] selectors;
    }

    mapping(uint256 id => S.Invoice) private model;
    uint256 private count;
    uint256 private startingBalance;
    uint256 private expectedAllowance;

    function setUp() public override {
        super.setUp();
        startingBalance = basket.balanceOf(PAYER);
        issue(false, false, 0);
        issue(true, false, 99);
        issue(true, true, 99);
    }

    function targetContracts() external view returns (address[] memory targets) {
        targets = new address[](1);
        targets[0] = address(this);
    }

    function targetSelectors() external view returns (FuzzSelector[] memory targets) {
        bytes4[] memory actions = new bytes4[](5);
        actions[0] = this.issue.selector;
        actions[1] = this.cancel.selector;
        actions[2] = this.replace.selector;
        actions[3] = this.pay.selector;
        actions[4] = this.advanceTime.selector;
        targets = new FuzzSelector[](1);
        targets[0] = FuzzSelector({addr: address(this), selectors: actions});
    }

    function issue(bool underlying, bool shortfall, uint64 units) public {
        S.InvoiceTerms memory request = terms(underlying ? 1 : 0, count + 1);
        // The fixture pays one base unit per share unit on each leg.
        // Bound requests so even a full campaign can never exhaust the payer.
        request.shares = uint256(units) + 1;
        if (underlying) {
            request.minimumOut[0] = 1;
            request.minimumOut[1] = shortfall ? request.shares + 1 : request.shares;
        }
        uint256 id = app.createInvoice(request);
        remember(id, request, 0);
    }

    function remember(uint256 id, S.InvoiceTerms memory request, uint256 predecessor) private {
        ++count;
        require(id == count, "invoice sequence");
        S.Invoice storage expected = model[id];
        expected.recipient = address(this);
        expected.terms = request;
        expected.predecessor = predecessor;
        if (request.mode == 1) expected.assets = basket.assets();
    }

    function advanceTime(uint256 seed) external {
        VM.warp(block.timestamp + 1 + seed % 12 hours);
        VM.roll(block.number + 1);
    }

    function isOpen(S.Invoice storage invoice) private view returns (bool) {
        return invoice.status == S.Status.Open && block.timestamp < invoice.terms.expiresAt;
    }

    function cancel(uint256 seed) external {
        uint256 id = 1 + seed % count;
        S.Invoice storage expected = model[id];
        bool allowed = isOpen(expected);
        try app.cancelInvoice(id) {
            require(allowed, "canceled terminal invoice");
            expected.status = S.Status.Canceled;
        } catch {
            require(!allowed, "cancel failed");
        }
    }

    function replace(uint256 seed, bool underlying, bool invalid) external {
        uint256 id = 1 + seed % count;
        S.Invoice storage old = model[id];
        S.InvoiceTerms memory request = terms(underlying ? 1 : 0, count + 1);
        if (invalid) request.shares = 0;
        bool allowed = isOpen(old) && !invalid;
        try app.replaceInvoice(id, request) returns (uint256 successor) {
            require(allowed, "invalid replacement");
            old.status = S.Status.Replaced;
            old.successor = successor;
            remember(successor, request, id);
        } catch {
            require(!allowed, "replace failed");
            require(app.invoiceIdFor(address(this), request.clientRef) == 0, "orphan reference");
        }
    }

    function pay(uint256 seed) external {
        uint256 id = 1 + seed % count;
        S.Invoice storage expected = model[id];
        uint256 amount = expected.terms.shares;
        bool deliverable = expected.terms.mode == 0 || expected.terms.minimumOut[1] <= amount;
        bool allowed = isOpen(expected) && deliverable;
        if (expectedAllowance != amount) {
            VM.prank(PAYER);
            require(basket.approve(address(app), amount), "approval");
            expectedAllowance = amount;
        }
        VM.prank(PAYER);
        try app.pay(id) {
            require(allowed, "unexpected payment");
            expectedAllowance = 0;
            expected.status = S.Status.Paid;
            expected.paidBy = PAYER;
            expected.settlementBlock = block.number;
        } catch {
            require(!allowed, "pay failed");
        }
    }

    function invariant_historyAndBalancesMatchExactlyOnceDelivery() public view {
        uint256 shares;
        uint256 underlying;
        for (uint256 id = 1; id <= count; ++id) {
            S.Invoice memory expected = model[id];
            if (expected.status == S.Status.Open && !isOpen(model[id])) expected.status = S.Status.Expired;
            require(keccak256(abi.encode(app.getInvoice(id))) == keccak256(abi.encode(expected)), "history changed");
            require(app.invoiceIdFor(address(this), expected.terms.clientRef) == id, "reference changed");
            if (expected.status != S.Status.Paid) continue;
            if (expected.terms.mode == 0) shares += expected.terms.shares;
            else underlying += expected.terms.shares;
        }
        require(basket.balanceOf(PAYER) == startingBalance - shares - underlying, "payer debit");
        require(basket.balanceOf(address(this)) == shares, "share credit");
        require(basket.totalSupply() == startingBalance - underlying, "shares burned");
        require(basket.balanceOf(address(app)) == 0, "share residue");
        require(basket.allowance(PAYER, address(app)) == expectedAllowance, "allowance changed");
        address[] memory assets = basket.assets();
        for (uint256 i; i < assets.length; ++i) {
            require(IERC20(assets[i]).balanceOf(address(this)) == underlying, "asset credit");
        }
    }
}

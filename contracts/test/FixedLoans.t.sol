// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Payfold as S} from "../src/Payfold.sol";
import {SettlementFixture, MockAsset} from "./SettlementFixture.sol";

interface LoanVm {
    function etch(address target, bytes calldata code) external;
    function chainId(uint256 id) external;
    function expectRevert() external;
}

contract RestrictableUsd is MockAsset {
    bool public paused;
    bool public pauseApprovals;
    bool public blockNonZero;
    bool public malformedZeroTransfer;
    mapping(address => bool) public malformedTransferTo;
    mapping(address => bool) public blocked;

    error TokenPaused();
    error ApprovalsPaused();
    error NonZeroTransferBlocked();
    error AccountBlocked(address account);

    function setPaused(bool value) external {
        paused = value;
    }

    function setPauseApprovals(bool value) external {
        pauseApprovals = value;
    }

    function setBlockNonZero(bool value) external {
        blockNonZero = value;
    }

    function setMalformedZeroTransfer(bool value) external {
        malformedZeroTransfer = value;
    }

    function setMalformedTransferTo(address account, bool value) external {
        malformedTransferTo[account] = value;
    }

    function setBlocked(address account, bool value) external {
        blocked[account] = value;
    }

    function approve(address spender, uint256 value) public override returns (bool) {
        if (pauseApprovals) revert ApprovalsPaused();
        return super.approve(spender, value);
    }

    function transfer(address to, uint256 value) public override returns (bool) {
        if (malformedZeroTransfer && value == 0) {
            assembly {
                mstore(0x00, 2)
                return(0x00, 0x20)
            }
        }
        return super.transfer(to, value);
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (malformedTransferTo[to]) {
            assembly {
                mstore(0x00, 2)
                return(0x00, 0x20)
            }
        }
        return super.transferFrom(from, to, value);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (paused) revert TokenPaused();
        if (blockNonZero && from != address(0) && to != address(0) && value > 0) revert NonZeroTransferBlocked();
        if (from != address(0) && blocked[from]) revert AccountBlocked(from);
        if (to != address(0) && blocked[to]) revert AccountBlocked(to);
        super._update(from, to, value);
    }
}

contract FixedLoansTest is SettlementFixture {
    LoanVm private constant FORK = LoanVm(address(VM));
    address private constant LENDER = address(0xA1);
    address private constant LENDER2 = address(0xA2);
    address private constant OTHER = address(0xB1);
    RestrictableUsd private usd;

    function setUp() public override {
        super.setUp();
        FORK.chainId(31337);
        usd = RestrictableUsd(app.USDC());
        FORK.etch(address(usd), type(RestrictableUsd).runtimeCode);
        usd.mint(LENDER, 100e6);
        usd.mint(PAYER, 5e6);
    }

    function approveUsd(address account, uint256 value) private {
        VM.prank(account);
        require(usd.approve(address(app), value));
    }

    function offer(address target) private returns (uint256) {
        approveUsd(LENDER, 20e6);
        VM.prank(LENDER);
        return app.createOffer(20e6, 1 ether, 20200000, uint64(block.timestamp + 1 days), 30 days, target);
    }

    function take(uint256 id) private {
        VM.prank(PAYER);
        require(basket.approve(address(app), 1 ether));
        VM.prank(PAYER);
        app.acceptOffer(id);
    }

    function testLoanAcrossInvoiceBatchAndGraceRepayment() public {
        uint256 id = offer(address(0));
        take(id);
        S.Loan memory loan = app.getLoan(id);
        require(
            loan.borrower == PAYER && loan.dueAt == block.timestamp + 30 days && loan.claimAt == loan.dueAt + 2 days
        );
        require(usd.balanceOf(PAYER) == 25e6 && usd.balanceOf(LENDER) == 80e6);
        require(app.openOffer(LENDER) == 0 && app.activeDebts(PAYER) == 1);
        require(usd.allowance(LENDER, address(app)) == 0 && basket.allowance(PAYER, address(app)) == 0);
        uint256[] memory ids = new uint256[](2);
        ids[0] = app.createInvoice(terms(0, 1));
        ids[1] = app.createInvoice(terms(1, 2));
        VM.prank(PAYER);
        require(basket.approve(address(app), 200));
        VM.prank(PAYER);
        app.payBatch(ids, 200);
        require(app.lockedCompute() == 1 ether && basket.balanceOf(address(app)) == 1 ether);
        VM.warp(loan.claimAt - 1);
        VM.expectRevert(S.GracePeriodActive.selector);
        VM.prank(LENDER);
        app.claimCollateral(id);
        approveUsd(PAYER, loan.repayment);
        VM.prank(PAYER);
        app.repayLoan(id);
        require(app.getLoan(id).status == S.LoanStatus.Repaid);
        require(usd.balanceOf(LENDER) == 100200000 && usd.balanceOf(PAYER) == 4800000);
        require(basket.balanceOf(PAYER) == 1e24 - 200 && app.lockedCompute() == 0 && app.activeDebts(PAYER) == 0);
        VM.warp(loan.claimAt);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(LENDER);
        app.claimCollateral(id);
    }

    function testClaimBoundaryAndConcurrentDebt() public {
        uint256 id = offer(PAYER);
        take(id);
        uint256 second = offer(PAYER);
        take(second);
        require(app.lockedCompute() == 2 ether);
        VM.warp(app.getLoan(id).claimAt);
        VM.expectRevert(S.RepaymentClosed.selector);
        VM.prank(PAYER);
        app.repayLoan(id);
        VM.expectRevert(S.UnauthorizedLoanParty.selector);
        VM.prank(OTHER);
        app.claimCollateral(id);
        VM.prank(LENDER);
        app.claimCollateral(id);
        require(
            basket.balanceOf(LENDER) == 0.8 ether && basket.balanceOf(PAYER) == 1e24 - 1.8 ether
                && app.lockedCompute() == 1 ether
        );
        require(app.activeDebts(PAYER) == 1 && app.getLoan(id).status == S.LoanStatus.Claimed);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(LENDER);
        app.claimCollateral(id);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(PAYER);
        app.repayLoan(id);
    }

    function testUnauthorisedExpiredAndCancelled() public {
        uint256 id = offer(PAYER);
        VM.expectRevert(S.UnauthorizedLoanParty.selector);
        VM.prank(OTHER);
        app.acceptOffer(id);
        VM.expectRevert(S.UnauthorizedLoanParty.selector);
        VM.prank(PAYER);
        app.cancelOffer(id);
        VM.prank(LENDER);
        app.cancelOffer(id);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(PAYER);
        app.acceptOffer(id);
        id = offer(address(0));
        VM.expectRevert(S.UnauthorizedLoanParty.selector);
        VM.prank(LENDER);
        app.acceptOffer(id);
        VM.warp(app.getLoan(id).offerExpiry);
        require(app.getLoan(id).status == S.LoanStatus.Expired);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(PAYER);
        app.acceptOffer(id);
        require(offer(PAYER) == id + 1);
    }

    function testStaleFundingRollsBackCollateralAndAllowance() public {
        uint256 id = offer(PAYER);
        approveUsd(LENDER, 0);
        VM.prank(PAYER);
        require(basket.approve(address(app), 1 ether));
        VM.expectRevert(S.LoanApprovalMismatch.selector);
        VM.prank(PAYER);
        app.acceptOffer(id);
        require(
            app.lockedCompute() == 0 && basket.balanceOf(PAYER) == 1e24
                && basket.allowance(PAYER, address(app)) == 1 ether
        );
        require(app.getLoan(id).status == S.LoanStatus.Open && app.activeDebts(PAYER) == 0);
        approveUsd(LENDER, 20e6);
        take(id);
        approveUsd(PAYER, type(uint256).max);
        VM.expectRevert(S.LoanApprovalMismatch.selector);
        VM.prank(PAYER);
        app.repayLoan(id);
        require(app.lockedCompute() == 1 ether && app.getLoan(id).status == S.LoanStatus.Active);
        require(usd.balanceOf(LENDER) == 80e6);
    }

    function testOfferAndRepaymentAuthorityCannotOverlap() public {
        uint256 id = offer(address(0));
        uint64 end = uint64(block.timestamp + 1 hours);
        VM.expectRevert(S.ConflictingOfferOrDebt.selector);
        VM.prank(LENDER);
        app.createOffer(20e6, 5, 20e6, end, 1 days, PAYER);
        approveUsd(PAYER, 1e6);
        VM.prank(PAYER);
        uint256 own = app.createOffer(1e6, 5, 1e6, end, 1 days, OTHER);
        VM.expectRevert(S.ConflictingOfferOrDebt.selector);
        VM.prank(PAYER);
        app.acceptOffer(id);
        VM.prank(PAYER);
        app.cancelOffer(own);
        take(id);
        VM.expectRevert(S.ConflictingOfferOrDebt.selector);
        VM.prank(PAYER);
        app.createOffer(1e6, 5, 1e6, end, 1 days, OTHER);
        VM.expectRevert(S.UnauthorizedLoanParty.selector);
        VM.prank(OTHER);
        app.repayLoan(id);
    }

    function testBoundsAndUnsupportedNetwork() public {
        uint64 end = uint64(block.timestamp + 1 days);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        app.createOffer(100, 5, 111, end, 1 days, PAYER);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        app.createOffer(100, 5, 100, end, 91 days, PAYER);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        app.createOffer(100, 5, 100, end + 7 days, 1 days, PAYER);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        app.createOffer(100, 4, 100, end, 1 days, PAYER);
        FORK.chainId(1);
        VM.expectRevert(S.UnsupportedLoanNetwork.selector);
        app.createOffer(100, 5, 100, end, 1 days, PAYER);
    }

    function testFuzzElysiumDefaultSplit(uint64 seed, bool borrowerSettles) public {
        FORK.chainId(99901);
        uint256 pledge = uint256(seed) + 5;
        approveUsd(LENDER, 20e6);
        VM.prank(LENDER);
        uint256 id = app.createOffer(20e6, pledge, 20200000, uint64(block.timestamp + 1 days), 30 days, PAYER);
        VM.prank(PAYER);
        require(basket.approve(address(app), pledge));
        VM.prank(PAYER);
        app.acceptOffer(id);
        VM.warp(app.getLoan(id).claimAt);
        VM.prank(borrowerSettles ? PAYER : LENDER);
        app.claimCollateral(id);
        uint256 lenderShare = pledge * 4 / 5;
        require(basket.balanceOf(LENDER) == lenderShare && basket.balanceOf(PAYER) == 1e24 - lenderShare);
        require(app.lockedCompute() == 0 && basket.balanceOf(address(app)) == 0 && app.activeDebts(PAYER) == 0);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(borrowerSettles ? LENDER : PAYER);
        app.claimCollateral(id);
    }

    function testRepaymentFallbackMultipleLendersSuccessiveCreditsAndExactWithdrawals() public {
        usd.mint(LENDER2, 100e6);
        uint256 id1 = offer(PAYER);
        take(id1);
        uint256 id2 = offer(PAYER);
        take(id2);

        approveUsd(LENDER2, 15e6);
        VM.prank(LENDER2);
        uint256 id3 = app.createOffer(15e6, 1 ether, 15150000, uint64(block.timestamp + 1 days), 30 days, PAYER);
        take(id3);

        S.Loan memory loan1 = app.getLoan(id1);
        S.Loan memory loan2 = app.getLoan(id2);
        S.Loan memory loan3 = app.getLoan(id3);

        // Restrict both lenders on USDC after origination.
        usd.setBlocked(LENDER, true);
        usd.setBlocked(LENDER2, true);

        // First held credit for LENDER.
        approveUsd(PAYER, loan1.repayment);
        VM.expectEmit(address(app));
        emit S.RepaymentHeld(id1, LENDER, loan1.repayment);
        VM.expectEmit(address(app));
        emit S.LoanRepaid(id1, LENDER, PAYER);
        VM.prank(PAYER);
        app.repayLoan(id1);

        // Second successive held credit for LENDER.
        approveUsd(PAYER, loan2.repayment);
        VM.expectEmit(address(app));
        emit S.RepaymentHeld(id2, LENDER, loan2.repayment);
        VM.prank(PAYER);
        app.repayLoan(id2);

        // Held credit for independent LENDER2.
        approveUsd(PAYER, loan3.repayment);
        VM.expectEmit(address(app));
        emit S.RepaymentHeld(id3, LENDER2, loan3.repayment);
        VM.prank(PAYER);
        app.repayLoan(id3);

        uint256 lenderTotal = loan1.repayment + loan2.repayment;
        uint256 aggregate = lenderTotal + loan3.repayment;
        require(basket.balanceOf(PAYER) == 1e24 && app.lockedCompute() == 0 && app.activeDebts(PAYER) == 0);
        require(app.claimableUsdc(LENDER) == lenderTotal && app.claimableUsdc(LENDER2) == loan3.repayment);
        require(app.lockedUsdc() == aggregate && usd.balanceOf(address(app)) == aggregate);

        // Invalid or blocked withdrawals preserve individual and aggregate accounting.
        VM.expectRevert(S.InvalidLoanTerms.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(address(0), loan1.repayment);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(address(app), loan1.repayment);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(address(usd), loan1.repayment);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(address(basket), loan1.repayment);
        VM.expectRevert(S.InvalidLoanTerms.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(OTHER, 0);
        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(OTHER, lenderTotal + 1);
        VM.expectRevert(abi.encodeWithSelector(RestrictableUsd.AccountBlocked.selector, LENDER));
        VM.prank(LENDER);
        app.withdrawRepayment(LENDER, loan1.repayment);
        require(app.claimableUsdc(LENDER) == lenderTotal && app.lockedUsdc() == aggregate);

        // Exact-amount withdrawal moves ONLY loan1.repayment; loan2.repayment and LENDER2 remain held.
        VM.expectEmit(address(app));
        emit S.RepaymentWithdrawn(LENDER, OTHER, loan1.repayment);
        VM.prank(LENDER);
        app.withdrawRepayment(OTHER, loan1.repayment);
        require(usd.balanceOf(OTHER) == loan1.repayment);
        require(app.claimableUsdc(LENDER) == loan2.repayment);
        require(app.claimableUsdc(LENDER2) == loan3.repayment);
        require(app.lockedUsdc() == loan2.repayment + loan3.repayment);

        // Remaining credits withdraw independently to zero aggregate residue.
        VM.prank(LENDER);
        app.withdrawRepayment(OTHER, loan2.repayment);
        VM.prank(LENDER2);
        app.withdrawRepayment(OTHER, loan3.repayment);
        require(usd.balanceOf(OTHER) == aggregate);
        require(app.claimableUsdc(LENDER) == 0 && app.claimableUsdc(LENDER2) == 0);
        require(app.lockedUsdc() == 0 && usd.balanceOf(address(app)) == 0);

        VM.expectRevert(S.LoanUnavailable.selector);
        VM.prank(LENDER);
        app.withdrawRepayment(OTHER, 1);
    }

    function testGlobalUsdcPauseBlocksSeizureAllowsBoundedExtensionAndUnlocksAtCap() public {
        uint256 id = offer(PAYER);
        take(id);
        S.Loan memory loan = app.getLoan(id);

        // Cannot abuse grace extension while USDC is transferable.
        VM.warp(loan.claimAt - 1 hours);
        VM.expectRevert(S.UsdcNotRestricted.selector);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id);

        // Borrower with insufficient USDC balance cannot extend even during a pause.
        uint256 payerBalance = usd.balanceOf(PAYER);
        VM.prank(PAYER);
        require(usd.transfer(OTHER, payerBalance - (loan.repayment - 1)));
        usd.setPaused(true);
        VM.expectRevert(S.LoanApprovalMismatch.selector);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id);
        usd.setPaused(false);
        VM.prank(OTHER);
        require(usd.transfer(PAYER, payerBalance - (loan.repayment - 1)));

        // Global USDC pause hits before claimAt (even with zero USDC allowance and approvals paused).
        usd.setPaused(true);
        usd.setPauseApprovals(true);
        require(usd.allowance(PAYER, address(app)) == 0);
        uint64 expectedClaimAt = uint64(block.timestamp) + 2 days;
        VM.expectEmit(address(app));
        emit S.LoanGraceExtended(id, PAYER, expectedClaimAt);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id);
        require(app.getLoan(id).claimAt == expectedClaimAt);

        // Once USDC unpauses during the extended window, borrower approves and repays cleanly.
        usd.setPaused(false);
        usd.setPauseApprovals(false);
        VM.warp(expectedClaimAt - 1);
        approveUsd(PAYER, loan.repayment);
        VM.prank(PAYER);
        app.repayLoan(id);
        require(app.getLoan(id).status == S.LoanStatus.Repaid && basket.balanceOf(PAYER) == 1e24);

        // Second loan: under a permanent pause past dueAt + 14 days, collateral is never permanently trapped.
        uint256 id2 = offer(PAYER);
        take(id2);
        S.Loan memory loan2 = app.getLoan(id2);
        usd.setPaused(true);

        // Repeated extensions before each claimAt cap at dueAt + 14 days, then revert GraceExtensionExhausted.
        for (uint256 step; step < 6; ++step) {
            VM.warp(app.getLoan(id2).claimAt - 1);
            VM.prank(PAYER);
            app.extendGraceOnUsdcPause(id2);
        }
        VM.warp(app.getLoan(id2).claimAt - 1);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id2);
        require(app.getLoan(id2).claimAt == loan2.dueAt + 14 days);

        VM.warp(loan2.dueAt + 14 days - 1);
        VM.expectRevert(S.GraceExtensionExhausted.selector);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id2);
        VM.expectRevert(S.GracePeriodActive.selector);
        VM.prank(LENDER);
        app.claimCollateral(id2);

        // At dueAt + 14 days, repayment/extension stay closed and lender can claim despite the pause.
        VM.warp(loan2.dueAt + 14 days);
        VM.expectRevert(S.RepaymentClosed.selector);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id2);
        VM.prank(LENDER);
        app.claimCollateral(id2);
        require(app.getLoan(id2).status == S.LoanStatus.Claimed && app.lockedCompute() == 0);
    }

    function testGraceLimitationsApprovalPauseConcurrentLoansAndDefaultFinality() public {
        // 1) Amount-specific restriction: zero-value self-transfer succeeds, nonzero transferFrom fails.
        uint256 id1 = offer(PAYER);
        take(id1);
        S.Loan memory loan1 = app.getLoan(id1);
        approveUsd(PAYER, loan1.repayment);
        usd.setBlockNonZero(true);

        VM.expectRevert(RestrictableUsd.NonZeroTransferBlocked.selector);
        VM.prank(PAYER);
        app.repayLoan(id1);

        VM.warp(loan1.claimAt - 1 hours);
        VM.expectRevert(S.UsdcNotRestricted.selector);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id1);

        VM.warp(loan1.claimAt);
        VM.prank(LENDER);
        app.claimCollateral(id1);
        require(app.getLoan(id1).status == S.LoanStatus.Claimed);
        usd.setBlockNonZero(false);
        approveUsd(PAYER, 0);

        // 2) Early extension at dueAt + 1 hour moves claimAt by only 1 hour (48h from call).
        uint256 id2 = offer(PAYER);
        take(id2);
        S.Loan memory loan2 = app.getLoan(id2);
        usd.setPaused(true);
        VM.warp(loan2.dueAt + 1 hours);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id2);
        require(app.getLoan(id2).claimAt == loan2.claimAt + 1 hours);
        usd.setPaused(false);
        approveUsd(PAYER, loan2.repayment);
        VM.prank(PAYER);
        app.repayLoan(id2);

        // 3) M-1: Concurrent loans with different repayment amounts both extend while approve() is paused.
        usd.mint(LENDER2, 100e6);
        uint256 id3 = offer(PAYER);
        take(id3);
        approveUsd(LENDER2, 15e6);
        VM.prank(LENDER2);
        uint256 id4 = app.createOffer(15e6, 1 ether, 15150000, uint64(block.timestamp + 1 days), 30 days, PAYER);
        take(id4);
        S.Loan memory loan3 = app.getLoan(id3);
        S.Loan memory loan4 = app.getLoan(id4);
        require(loan3.repayment != loan4.repayment);

        usd.setPaused(true);
        usd.setPauseApprovals(true);
        VM.expectRevert(RestrictableUsd.ApprovalsPaused.selector);
        VM.prank(PAYER);
        usd.approve(address(app), loan3.repayment);

        VM.warp(loan3.claimAt - 1 hours);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id3);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id4);
        require(app.getLoan(id3).claimAt == uint64(block.timestamp) + 2 days);
        require(app.getLoan(id4).claimAt == uint64(block.timestamp) + 2 days);

        usd.setPaused(false);
        usd.setPauseApprovals(false);
        approveUsd(PAYER, loan3.repayment);
        VM.prank(PAYER);
        app.repayLoan(id3);
        approveUsd(PAYER, loan4.repayment);
        VM.prank(PAYER);
        app.repayLoan(id4);

        // 4) M-2: Defaulted borrower past claimAt cannot resurrect an expired loan during a later USDC pause.
        uint256 id5 = offer(PAYER);
        take(id5);
        S.Loan memory loan5 = app.getLoan(id5);
        // Healthy USDC through claimAt; borrower defaults and lender waits before claiming.
        VM.warp(loan5.claimAt + 2 days);
        // Later USDC pause occurs before dueAt + 14 days: borrower still cannot extend or repay.
        usd.setPaused(true);
        VM.expectRevert(S.RepaymentClosed.selector);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id5);
        VM.expectRevert(S.UsdcTransfersRestricted.selector);
        VM.prank(LENDER);
        app.claimCollateral(id5);

        // Once pause clears, repayment stays closed and lender claims the vested default split.
        usd.setPaused(false);
        approveUsd(PAYER, loan5.repayment);
        VM.expectRevert(S.RepaymentClosed.selector);
        VM.prank(PAYER);
        app.repayLoan(id5);
        VM.prank(LENDER);
        app.claimCollateral(id5);
        require(app.getLoan(id5).status == S.LoanStatus.Claimed);
    }

    function testMalformedNonBooleanReturnAndCodelessTokenDoNotPanicOrFalsePass() public {
        uint256 id1 = offer(PAYER);
        take(id1);
        S.Loan memory loan1 = app.getLoan(id1);

        // Non-boolean 32-byte word (uint256(2)) in zero-value probe cleanly reports restricted without ABI panic.
        usd.setMalformedZeroTransfer(true);
        VM.warp(loan1.claimAt - 1 hours);
        VM.prank(PAYER);
        app.extendGraceOnUsdcPause(id1);
        require(app.getLoan(id1).claimAt == uint64(block.timestamp) + 2 days);

        // Non-boolean 32-byte word (uint256(2)) in direct transferFrom cleanly triggers held-USDC fallback.
        usd.setMalformedZeroTransfer(false);
        usd.setMalformedTransferTo(LENDER, true);
        approveUsd(PAYER, loan1.repayment);
        VM.expectEmit(address(app));
        emit S.RepaymentHeld(id1, LENDER, loan1.repayment);
        VM.prank(PAYER);
        app.repayLoan(id1);
        require(app.getLoan(id1).status == S.LoanStatus.Repaid && app.claimableUsdc(LENDER) == loan1.repayment);
        usd.setMalformedTransferTo(LENDER, false);

        // Codeless USDC address returns (true, "") on low-level call; _callSucceeded must return false.
        uint256 id2 = offer(PAYER);
        take(id2);
        S.Loan memory loan2 = app.getLoan(id2);
        VM.warp(loan2.claimAt);
        FORK.etch(address(usd), "");
        VM.expectRevert(S.UsdcTransfersRestricted.selector);
        VM.prank(LENDER);
        app.claimCollateral(id2);
    }
}

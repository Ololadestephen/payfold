// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Payfold as S} from "../src/Payfold.sol";
import {SettlementFixture, MockAsset} from "./SettlementFixture.sol";

interface LoanVm {
    function etch(address target, bytes calldata code) external;
    function chainId(uint256 id) external;
    function expectRevert() external;
}

contract FixedLoansTest is SettlementFixture {
    LoanVm private constant FORK = LoanVm(address(VM));
    address private constant LENDER = address(0xA1);
    address private constant OTHER = address(0xB1);
    MockAsset private usd;

    function setUp() public override {
        super.setUp();
        FORK.chainId(31337);
        usd = MockAsset(app.USDC());
        FORK.etch(address(usd), type(MockAsset).runtimeCode);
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
}

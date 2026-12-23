// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Payfold as S} from "../src/Payfold.sol";
import {SettlementFixture, MockAsset} from "./SettlementFixture.sol";

interface GasVm {
    function deal(address account, uint256 balance) external;
    function chainId(uint256 id) external;
    function etch(address target, bytes calldata code) external;
    function startPrank(address sender) external;
    function stopPrank() external;
    function expectEmit(bool, bool, bool, bool, address) external;
}

contract RejectingReceiver {
    receive() external payable {
        revert("no native");
    }
}

contract ReentrantReceiver {
    S public immutable APP;
    uint256 public targetId;
    uint8 public attackMode;

    constructor(S app_) {
        APP = app_;
    }

    function arm(uint256 id, uint8 mode) external {
        targetId = id;
        attackMode = mode;
    }

    function create(S.InvoiceTerms calldata t) external returns (uint256) {
        return APP.createInvoice(t);
    }

    receive() external payable {
        if (attackMode == 0) {
            APP.pay(targetId);
        } else if (attackMode == 1) {
            APP.payWithGas{value: 0}(targetId, 0);
        } else if (attackMode == 2) {
            APP.sendCompute(address(0x9999), 1, 0);
        } else {
            uint256[] memory ids = new uint256[](2);
            ids[0] = targetId;
            ids[1] = targetId + 1;
            uint256[] memory gifts = new uint256[](2);
            APP.payBatchWithGas(ids, 200, gifts);
        }
    }
}

contract GasGiftTest is SettlementFixture {
    GasVm private constant GVM = GasVm(address(VM));
    address private constant ALICE = address(0xA11CE);
    address private constant BOB = address(0xB0B);

    function setUp() public override {
        super.setUp();
        GVM.deal(PAYER, 10 ether);
        GVM.deal(ALICE, 0);
        GVM.deal(BOB, 0);
    }

    function testDirectSendComputeWithAndWithoutGift() public {
        uint256 shares = 0.05 ether;
        uint256 gift = 0.015 ether;
        // Pre-existing force-sent native balance on Payfold must never be spent.
        GVM.deal(address(app), 1 ether);
        uint256 payerBeforeShares = basket.balanceOf(PAYER);
        uint256 payerBeforeNative = PAYER.balance;

        GVM.startPrank(PAYER);
        require(basket.approve(address(app), shares));
        GVM.expectEmit(true, true, false, true, address(app));
        emit S.DirectPayment(PAYER, ALICE, shares, gift);
        app.sendCompute{value: gift}(ALICE, shares, gift);
        GVM.stopPrank();

        require(basket.balanceOf(ALICE) == shares, "alice shares");
        require(ALICE.balance == gift, "alice native");
        require(payerBeforeShares - basket.balanceOf(PAYER) == shares, "payer shares");
        require(payerBeforeNative - PAYER.balance == gift, "payer native");
        require(basket.allowance(PAYER, address(app)) == 0, "allowance zero");
        require(address(app).balance == 1 ether, "no retained or spent native");

        // Zero-gift sendCompute skips native transfer and emits exact 0 gift.
        GVM.startPrank(PAYER);
        require(basket.approve(address(app), shares));
        GVM.expectEmit(true, true, false, true, address(app));
        emit S.DirectPayment(PAYER, BOB, shares, 0);
        app.sendCompute(BOB, shares, 0);
        GVM.stopPrank();

        require(basket.balanceOf(BOB) == shares, "bob shares");
        require(BOB.balance == 0, "bob native zero");
        require(address(app).balance == 1 ether, "unchanged contract native");
    }

    function testDirectSendComputeRejectsBadInputsAndValueMismatch() public {
        uint256 shares = 0.02 ether;
        GVM.startPrank(PAYER);
        require(basket.approve(address(app), shares));

        // Underpayment and overpayment
        VM.expectRevert(S.NativeGiftMismatch.selector);
        app.sendCompute{value: 0.01 ether - 1}(ALICE, shares, 0.01 ether);
        VM.expectRevert(S.NativeGiftMismatch.selector);
        app.sendCompute{value: 0.01 ether + 1}(ALICE, shares, 0.01 ether);

        // Invalid recipients: zero, self, contract, composite, USDC
        VM.expectRevert(S.InvalidDirectRecipient.selector);
        app.sendCompute(address(0), shares, 0);
        VM.expectRevert(S.InvalidDirectRecipient.selector);
        app.sendCompute(PAYER, shares, 0);
        VM.expectRevert(S.InvalidDirectRecipient.selector);
        app.sendCompute(address(app), shares, 0);
        VM.expectRevert(S.InvalidDirectRecipient.selector);
        app.sendCompute(address(basket), shares, 0);
        address usdcAddress = app.USDC();
        VM.expectRevert(S.InvalidDirectRecipient.selector);
        app.sendCompute(usdcAddress, shares, 0);

        // Zero shares
        VM.expectRevert(S.InvalidShareAmount.selector);
        app.sendCompute(ALICE, 0, 0);

        // Wrong approval (excess or short)
        require(basket.approve(address(app), shares + 1));
        VM.expectRevert(S.DirectAllowanceMismatch.selector);
        app.sendCompute(ALICE, shares, 0);
        require(basket.approve(address(app), shares - 1));
        VM.expectRevert(S.DirectAllowanceMismatch.selector);
        app.sendCompute(ALICE, shares, 0);
        GVM.stopPrank();
    }

    function testPayWithGasBothInvoiceModes() public {
        VM.prank(ALICE);
        uint256 sharesId = app.createInvoice(terms(0, 101));
        VM.prank(ALICE);
        uint256 assetId = app.createInvoice(terms(1, 102));
        uint256 gift1 = 0.01 ether;
        uint256 gift2 = 0.02 ether;

        GVM.startPrank(PAYER);
        require(basket.approve(address(app), 100));
        VM.expectRevert(S.NativeGiftMismatch.selector);
        app.payWithGas{value: gift1 - 1}(sharesId, gift1);

        GVM.expectEmit(true, true, true, true, address(app));
        emit S.GasGiftPaid(sharesId, PAYER, ALICE, gift1);
        app.payWithGas{value: gift1}(sharesId, gift1);

        require(basket.balanceOf(ALICE) == 100, "recipient shares");
        require(ALICE.balance == gift1, "recipient gift 1");
        require(address(app).balance == 0, "no retained gift 1");

        // Underlying asset mode + gift
        require(basket.approve(address(app), 100));
        address[] memory legs = basket.assets();
        GVM.expectEmit(true, true, true, true, address(app));
        emit S.GasGiftPaid(assetId, PAYER, ALICE, gift2);
        app.payWithGas{value: gift2}(assetId, gift2);
        GVM.stopPrank();

        require(MockAsset(legs[0]).balanceOf(ALICE) == 100, "leg0 redeemed");
        require(MockAsset(legs[1]).balanceOf(ALICE) == 100, "leg1 redeemed");
        require(ALICE.balance == gift1 + gift2, "recipient cumulative gifts");
        require(address(app).balance == 0, "no retained gift 2");
    }

    function testPayBatchWithGasMixedAllZeroAndRepeatedRecipient() public {
        VM.prank(ALICE);
        uint256 id1 = app.createInvoice(terms(0, 201));
        VM.prank(BOB);
        uint256 id2 = app.createInvoice(terms(0, 202));
        VM.prank(ALICE);
        uint256 id3 = app.createInvoice(terms(1, 203));

        uint256[] memory ids = new uint256[](3);
        ids[0] = id1;
        ids[1] = id2;
        ids[2] = id3;
        uint256[] memory gifts = new uint256[](3);
        gifts[0] = 0.01 ether;
        gifts[1] = 0; // Skipped zero gift
        gifts[2] = 0.005 ether; // Repeated recipient ALICE

        GVM.startPrank(PAYER);
        require(basket.approve(address(app), 300));

        // Mismatched length
        uint256[] memory shortGifts = new uint256[](2);
        VM.expectRevert(S.NativeGiftLengthMismatch.selector);
        app.payBatchWithGas{value: 0}(ids, 300, shortGifts);

        // Underpayment and overpayment
        VM.expectRevert(S.NativeGiftMismatch.selector);
        app.payBatchWithGas{value: 0.014 ether}(ids, 300, gifts);
        VM.expectRevert(S.NativeGiftMismatch.selector);
        app.payBatchWithGas{value: 0.016 ether}(ids, 300, gifts);

        app.payBatchWithGas{value: 0.015 ether}(ids, 300, gifts);
        GVM.stopPrank();

        require(ALICE.balance == 0.015 ether, "alice received both gifts");
        require(BOB.balance == 0, "bob received zero gift");
        require(basket.balanceOf(ALICE) == 100, "alice shares");
        require(basket.balanceOf(BOB) == 100, "bob shares");
        require(MockAsset(basket.assets()[0]).balanceOf(ALICE) == 100, "alice redeemed leg0");
        require(address(app).balance == 0, "no retained batch native");
        require(basket.allowance(PAYER, address(app)) == 0, "batch allowance zero");

        // All-zero batch succeeds cleanly with msg.value == 0
        VM.prank(ALICE);
        uint256 id4 = app.createInvoice(terms(0, 204));
        VM.prank(BOB);
        uint256 id5 = app.createInvoice(terms(0, 205));
        uint256[] memory zeroIds = new uint256[](2);
        zeroIds[0] = id4;
        zeroIds[1] = id5;
        uint256[] memory zeroGifts = new uint256[](2);

        GVM.startPrank(PAYER);
        require(basket.approve(address(app), 200));
        app.payBatchWithGas(zeroIds, 200, zeroGifts);
        GVM.stopPrank();

        require(ALICE.balance == 0.015 ether, "alice native unchanged");
        require(BOB.balance == 0, "bob native unchanged");
    }

    function testRejectingReceiverRollsBackSingleAndEntireBatch() public {
        RejectingReceiver blocker = new RejectingReceiver();
        uint256 shares = 100;
        uint256 gift = 0.01 ether;

        // 1) Direct sendCompute rolls back cleanly; prior approval remains
        uint256 payerBeforeShares = basket.balanceOf(PAYER);
        uint256 payerBeforeNative = PAYER.balance;
        GVM.startPrank(PAYER);
        require(basket.approve(address(app), shares));
        VM.expectRevert(abi.encodeWithSelector(S.NativeTransferFailed.selector, address(blocker)));
        app.sendCompute{value: gift}(address(blocker), shares, gift);
        GVM.stopPrank();

        require(basket.balanceOf(PAYER) == payerBeforeShares, "payer shares intact");
        require(PAYER.balance == payerBeforeNative, "payer native intact");
        require(basket.balanceOf(address(blocker)) == 0, "blocker shares 0");
        require(basket.allowance(PAYER, address(app)) == shares, "approval remains");

        // 2) Batch where second invoice rejects HYPE rolls back first invoice too
        VM.prank(ALICE);
        uint256 goodId = app.createInvoice(terms(0, 301));
        VM.prank(address(blocker));
        uint256 badId = app.createInvoice(terms(0, 302));

        uint256[] memory ids = new uint256[](2);
        ids[0] = goodId;
        ids[1] = badId;
        uint256[] memory gifts = new uint256[](2);
        gifts[0] = gift;
        gifts[1] = gift;

        GVM.startPrank(PAYER);
        require(basket.approve(address(app), shares * 2));
        VM.expectRevert(abi.encodeWithSelector(S.NativeTransferFailed.selector, address(blocker)));
        app.payBatchWithGas{value: gift * 2}(ids, shares * 2, gifts);
        GVM.stopPrank();

        require(app.getInvoice(goodId).status == S.Status.Open, "first invoice still open");
        require(app.getInvoice(badId).status == S.Status.Open, "second invoice still open");
        require(ALICE.balance == 0, "alice gift rolled back");
        require(basket.balanceOf(ALICE) == 0, "alice shares rolled back");
        require(basket.balanceOf(PAYER) == payerBeforeShares, "payer shares rolled back");
        require(address(app).balance == 0, "no retained native after rollback");
        require(basket.allowance(PAYER, address(app)) == shares * 2, "batch approval remains");

        // Sender removes rejected gift (sets gift[1] = 0) and batch succeeds
        gifts[1] = 0;
        VM.prank(PAYER);
        app.payBatchWithGas{value: gift}(ids, shares * 2, gifts);
        require(ALICE.balance == gift, "alice received gift");
        require(address(blocker).balance == 0, "blocker skipped native call");
        require(basket.balanceOf(address(blocker)) == shares, "blocker received shares");
    }

    function testReentrantReceiverBlockedOnAllPayablePaths() public {
        ReentrantReceiver attacker = new ReentrantReceiver(app);
        VM.prank(ALICE);
        uint256 otherId = app.createInvoice(terms(0, 401));
        uint256 attackerId = attacker.create(terms(0, 402));

        // Mode 0: direct sendCompute reentering pay()
        attacker.arm(otherId, 0);
        GVM.startPrank(PAYER);
        require(basket.approve(address(app), 100));
        VM.expectRevert(abi.encodeWithSelector(S.NativeTransferFailed.selector, address(attacker)));
        app.sendCompute{value: 0.01 ether}(address(attacker), 100, 0.01 ether);

        // Mode 1: payWithGas reentering payWithGas()
        attacker.arm(otherId, 1);
        VM.expectRevert(abi.encodeWithSelector(S.NativeTransferFailed.selector, address(attacker)));
        app.payWithGas{value: 0.01 ether}(attackerId, 0.01 ether);

        // Mode 2: payBatchWithGas reentering sendCompute()
        attacker.arm(otherId, 2);
        require(basket.approve(address(app), 200));
        uint256[] memory ids = new uint256[](2);
        ids[0] = otherId;
        ids[1] = attackerId;
        uint256[] memory gifts = new uint256[](2);
        gifts[0] = 0.005 ether;
        gifts[1] = 0.005 ether;
        VM.expectRevert(abi.encodeWithSelector(S.NativeTransferFailed.selector, address(attacker)));
        app.payBatchWithGas{value: 0.01 ether}(ids, 200, gifts);
        GVM.stopPrank();

        require(app.getInvoice(otherId).status == S.Status.Open, "other invoice untouched");
        require(app.getInvoice(attackerId).status == S.Status.Open, "attacker invoice untouched");
        require(address(app).balance == 0, "no retained native");
    }

    function testLoanCollateralIsolatedFromGasGiftPayments() public {
        GVM.chainId(31337);
        MockAsset usdcStub = new MockAsset();
        GVM.etch(app.USDC(), address(usdcStub).code);
        MockAsset usdc = MockAsset(app.USDC());
        usdc.mint(ALICE, 100e6);
        usdc.mint(BOB, 1e6);
        basket.fund(BOB, 1 ether);

        // Lock 1 Compute in a fixed-term loan
        GVM.startPrank(ALICE);
        require(usdc.approve(address(app), 20e6));
        uint256 loanId = app.createOffer(20e6, 1 ether, 21e6, uint64(block.timestamp + 1 days), 7 days, BOB);
        GVM.stopPrank();
        GVM.startPrank(BOB);
        require(basket.approve(address(app), 1 ether));
        app.acceptOffer(loanId);
        GVM.stopPrank();

        require(app.lockedCompute() == 1 ether, "locked compute");
        require(basket.balanceOf(address(app)) == 1 ether, "contract holds locked compute");

        // Run direct sendCompute + payWithGas (underlying) while loan collateral is locked
        VM.prank(ALICE);
        uint256 id = app.createInvoice(terms(1, 501));
        GVM.startPrank(PAYER);
        require(basket.approve(address(app), 100));
        app.sendCompute{value: 0.01 ether}(ALICE, 100, 0.01 ether);
        require(basket.approve(address(app), 100));
        app.payWithGas{value: 0.02 ether}(id, 0.02 ether);
        GVM.stopPrank();

        require(app.lockedCompute() == 1 ether, "locked compute unchanged");
        require(basket.balanceOf(address(app)) == 1 ether, "locked balance intact");
        require(address(app).balance == 0, "no retained native");

        // Borrower can still repay and recover full locked collateral
        GVM.startPrank(BOB);
        require(usdc.approve(address(app), 21e6));
        app.repayLoan(loanId);
        GVM.stopPrank();
        require(basket.balanceOf(BOB) == 1 ether, "borrower collateral returned");
        require(app.lockedCompute() == 0, "locked compute cleared");
    }
}

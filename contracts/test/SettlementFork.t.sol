// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Payfold as S} from "../src/Payfold.sol";
import {Composite, ComputeFixture, Token} from "./ComputeFixture.sol";

interface SettlementForkVm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function deployCode(string calldata artifactPath, bytes calldata constructorArgs) external returns (address);
    function deal(address account, uint256 balance) external;
    function warp(uint256 timestamp) external;
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
}

contract SettlementForkTest is ComputeFixture {
    // eth_getBlockByNumber at the pinned height. This header field is not an operational gas budget.
    uint256 constant HEADER_GAS_LIMIT = 1 << 50;
    address constant FACTORY = 0x8263E6DA770ee872c48A57E934Fc633f519205ab;
    address constant RECIPIENT = address(0xCAFE);
    bytes32 constant PAID = keccak256("InvoicePaid(uint256,address,address,uint8,uint256,address[],uint256[])");
    SettlementForkVm constant FORK_VM = SettlementForkVm(address(VM));

    struct Balances {
        uint256 payer;
        uint256 recipient;
        uint256 wrapper;
        uint256 allowance;
        uint256 supply;
        uint256[4] backing;
        uint256[4] credits;
    }

    event log_named_uint(string label, uint256 value);
    event log_named_address(string label, address value);

    function deploySettlement() private returns (S) {
        address[] memory approved = new address[](1);
        approved[0] = address(COMPUTE);
        // Use the built artifact to avoid embedding creation bytecode in the test runtime.
        return S(FORK_VM.deployCode("Payfold.sol:Payfold", abi.encode(FACTORY, approved)));
    }

    function testBatchCreditsAndSeparateReceipts() public {
        S settlement = deploySettlement();
        require(address(settlement).codehash == 0x5f74c5de89ffb3019c0a25f487872393164de9d68d6f4753f9b63b6b5e80b638);
        uint256[] memory ids = new uint256[](2);
        ids[0] = issue(settlement, terms(0, "keep"));
        ids[1] = issue(settlement, terms(1, "redeem"));
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(settlement), 2 * SHARE));
        Balances memory start = balances(settlement);
        FORK_VM.recordLogs();
        VM.prank(HOLDER);
        settlement.payBatch(ids, 2 * SHARE);
        SettlementForkVm.Log[] memory logs = FORK_VM.getRecordedLogs();
        uint256 count;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(settlement) || logs[i].topics[0] != PAID) continue;
            require(logs[i].topics[1] == bytes32(ids[count++]));
        }
        require(count == 2);
        Balances memory end = balances(settlement);
        require(start.payer - end.payer == 2 * SHARE && end.recipient - start.recipient == SHARE);
        require(start.wrapper == end.wrapper && end.allowance == 0 && start.supply - end.supply == SHARE);
        for (uint256 i; i < 4; ++i) {
            require(end.credits[i] - start.credits[i] == expectedPreview()[i]);
        }
    }

    function testDirectAndBatchWithGasGifts() public {
        S settlement = deploySettlement();
        FORK_VM.deal(HOLDER, 2 ether);
        FORK_VM.deal(RECIPIENT, 0);
        uint256 directShares = SHARE / 10;
        uint256 directGift = 0.01 ether;
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(settlement), directShares));
        VM.prank(HOLDER);
        settlement.sendCompute{value: directGift}(RECIPIENT, directShares, directGift);
        require(COMPUTE.balanceOf(RECIPIENT) == directShares && RECIPIENT.balance == directGift);
        require(address(settlement).balance == 0 && COMPUTE.allowance(HOLDER, address(settlement)) == 0);

        uint256[] memory ids = new uint256[](2);
        ids[0] = issue(settlement, terms(0, "gas-keep"));
        ids[1] = issue(settlement, terms(1, "gas-redeem"));
        uint256[] memory gifts = new uint256[](2);
        gifts[0] = 0;
        gifts[1] = 0.02 ether;
        Balances memory start = balances(settlement);
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(settlement), 2 * SHARE));
        VM.prank(HOLDER);
        settlement.payBatchWithGas{value: 0.02 ether}(ids, 2 * SHARE, gifts);
        Balances memory end = balances(settlement);
        require(start.payer - end.payer == 2 * SHARE && end.recipient - start.recipient == SHARE);
        require(RECIPIENT.balance == directGift + 0.02 ether && address(settlement).balance == 0);
        for (uint256 i; i < 4; ++i) {
            require(end.credits[i] - start.credits[i] == expectedPreview()[i]);
        }
    }

    function testFixedTermLendingWithRealElysiumTokens() public {
        S settlement = deploySettlement();
        Token usdc = Token(settlement.USDC());
        address poolManager = 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1;
        address lender = address(0x1E4D);
        // Fund lender and borrower (HOLDER) with real Elysium USDC on the isolated fork.
        VM.prank(poolManager);
        require(usdc.transfer(lender, 50e6));
        VM.prank(poolManager);
        require(usdc.transfer(HOLDER, 5e6));

        // 1) Create, accept, and repay a real USDC/Compute loan on Elysium tokens.
        VM.prank(lender);
        require(usdc.approve(address(settlement), 20e6));
        VM.prank(lender);
        uint256 id1 = settlement.createOffer(20e6, SHARE, 20200000, uint64(block.timestamp + 1 days), 7 days, HOLDER);

        uint256 holderComputeBefore = COMPUTE.balanceOf(HOLDER);
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(settlement), SHARE));
        VM.prank(HOLDER);
        settlement.acceptOffer(id1);
        require(settlement.lockedCompute() == SHARE && usdc.balanceOf(HOLDER) == 25e6);

        VM.prank(HOLDER);
        require(usdc.approve(address(settlement), 20200000));
        VM.prank(HOLDER);
        settlement.repayLoan(id1);
        require(settlement.getLoan(id1).status == S.LoanStatus.Repaid);
        require(settlement.lockedCompute() == 0 && COMPUTE.balanceOf(HOLDER) == holderComputeBefore);
        require(usdc.balanceOf(lender) == 50200000 && settlement.lockedUsdc() == 0);

        // 2) Create, accept, and settle a defaulted loan via the 80/20 split after the 48-hour grace period.
        VM.prank(lender);
        require(usdc.approve(address(settlement), 10e6));
        VM.prank(lender);
        uint256 id2 = settlement.createOffer(10e6, SHARE, 10100000, uint64(block.timestamp + 1 days), 7 days, HOLDER);
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(settlement), SHARE));
        VM.prank(HOLDER);
        settlement.acceptOffer(id2);
        FORK_VM.warp(settlement.getLoan(id2).claimAt);
        VM.prank(lender);
        settlement.claimCollateral(id2);
        require(settlement.getLoan(id2).status == S.LoanStatus.Claimed && settlement.lockedCompute() == 0);
        require(COMPUTE.balanceOf(lender) == (SHARE * 4) / 5);
        require(COMPUTE.balanceOf(HOLDER) == holderComputeBefore - (SHARE * 4) / 5);
    }

    function testBothModesAndReplacementOnOneInstance() public {
        S settlement = deploySettlement();
        emit log_named_address("Fork settlement", address(settlement));
        emit log_named_address("Payer", HOLDER);
        emit log_named_address("Recipient", RECIPIENT);
        emit log_named_uint("Pinned Elysium header gas limit", HEADER_GAS_LIMIT);
        emit log_named_uint("Forge block gas limit", block.gaslimit);

        uint256 sharesId = issue(settlement, terms(0, "shares"));
        approveShare(settlement);
        payAndVerify(settlement, sharesId, 0);

        S.InvoiceTerms memory stale = terms(1, "stale");
        stale.minimumOut[3] += 1;
        uint256 oldId = issue(settlement, stale);
        approveShare(settlement);
        verifyRevert(settlement, oldId);
        uint256 newId = replaceAndReview(settlement, oldId);
        payAndVerify(settlement, newId, 1);
    }

    function terms(uint8 mode, bytes32 ref) private view returns (S.InvoiceTerms memory) {
        uint256[] memory floors = mode == 0 ? new uint256[](0) : COMPUTE.previewRedeem(SHARE);
        return S.InvoiceTerms(address(COMPUTE), SHARE, mode, uint64(block.timestamp + 1 days), HOLDER, ref, floors);
    }

    function issue(S settlement, S.InvoiceTerms memory request) private returns (uint256 id) {
        VM.prank(RECIPIENT);
        uint256 start = gasleft();
        id = settlement.createInvoice(request);
        reportGas(request.mode == 0 ? "Create shares" : "Create underlying", start - gasleft());
        require(settlement.invoiceIdFor(RECIPIENT, request.clientRef) == id, "reference lookup");
    }

    function approveShare(S settlement) private {
        require(COMPUTE.allowance(HOLDER, address(settlement)) == 0, "existing allowance");
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(settlement), SHARE), "approval");
        require(COMPUTE.allowance(HOLDER, address(settlement)) == SHARE, "exact allowance");
    }

    function balances(S settlement) private view returns (Balances memory state) {
        state.payer = COMPUTE.balanceOf(HOLDER);
        state.recipient = COMPUTE.balanceOf(RECIPIENT);
        state.wrapper = COMPUTE.balanceOf(address(settlement));
        state.allowance = COMPUTE.allowance(HOLDER, address(settlement));
        state.supply = COMPUTE.totalSupply();
        address[4] memory assets = expectedAssets();
        for (uint256 i; i < assets.length; ++i) {
            state.backing[i] = Token(assets[i]).balanceOf(address(COMPUTE));
            state.credits[i] = Token(assets[i]).balanceOf(RECIPIENT);
        }
    }

    function verifyRevert(S settlement, uint256 id) private {
        S.Invoice memory original = settlement.getInvoice(id);
        require(original.status == S.Status.Open, "not open");
        Balances memory beforeState = balances(settlement);
        uint256 available = expectedPreview()[3];
        FORK_VM.recordLogs();
        VM.expectRevert(
            abi.encodeWithSelector(Composite.UnderMin.selector, expectedAssets()[3], available, available + 1)
        );
        VM.prank(HOLDER);
        settlement.pay(id);
        verifyReceipt(settlement, id, "", 0);
        require(keccak256(abi.encode(original)) == keccak256(abi.encode(settlement.getInvoice(id))), "invoice changed");
        require(keccak256(abi.encode(beforeState)) == keccak256(abi.encode(balances(settlement))), "balances changed");
        emit log_named_uint("Rejected invoice", id);
        emit log_named_uint("EQMU minimum", original.terms.minimumOut[3]);
        emit log_named_uint("EQMU available", available);
        emit log_named_uint("Allowance after rejected payment", COMPUTE.allowance(HOLDER, address(settlement)));
    }

    function replaceAndReview(S settlement, uint256 oldId) private returns (uint256 id) {
        S.InvoiceTerms memory request = terms(1, "replacement");
        for (uint256 i; i < request.minimumOut.length; ++i) {
            // ceil(q * 99 / 100), in native units.
            request.minimumOut[i] -= request.minimumOut[i] / 100;
        }
        Balances memory beforeState = balances(settlement);
        VM.prank(RECIPIENT);
        uint256 start = gasleft();
        id = settlement.replaceInvoice(oldId, request);
        reportGas("Replace underlying", start - gasleft());

        S.Invoice memory previous = settlement.getInvoice(oldId);
        require(previous.status == S.Status.Replaced && previous.successor == id, "old link");
        VM.expectRevert(abi.encodeWithSelector(S.InvoiceNotOpen.selector));
        VM.prank(HOLDER);
        settlement.pay(oldId);
        require(
            keccak256(abi.encode(beforeState)) == keccak256(abi.encode(balances(settlement))), "replacement moved funds"
        );

        S.Invoice memory next = settlement.getInvoice(id);
        require(next.status == S.Status.Open && next.predecessor == oldId, "new link");
        require(next.recipient == RECIPIENT && next.assets.length == 4, "new recipient or legs");
        require(keccak256(abi.encode(request)) == keccak256(abi.encode(next.terms)), "successor terms");
        for (uint256 i; i < 4; ++i) {
            require(next.assets[i] == expectedAssets()[i], "asset order");
        }
    }

    function payAndVerify(S settlement, uint256 id, uint8 mode) private {
        Balances memory prior = balances(settlement);
        FORK_VM.recordLogs();
        VM.prank(HOLDER);
        uint256 start = gasleft();
        settlement.pay(id);
        uint256 used = start - gasleft();
        Balances memory current = balances(settlement);
        require(prior.payer - current.payer == SHARE, "share debit");
        require(current.allowance == 0 && prior.wrapper == current.wrapper, "allowance or residue");
        S.Invoice memory invoice = settlement.getInvoice(id);
        require(invoice.status == S.Status.Paid && invoice.paidBy == HOLDER, "paid state");
        require(invoice.settlementBlock == block.number, "receipt block");
        require(invoice.recipient == RECIPIENT && invoice.terms.mode == mode && invoice.terms.shares == SHARE, "terms");

        verifyReceipt(settlement, id, measuredDelivery(invoice, prior, current), 1);
        reportGas(mode == 0 ? "Pay shares" : "Pay underlying", used);
        emit log_named_uint("Invoice ID", id);
        emit log_named_uint("Settlement block", invoice.settlementBlock);
        emit log_named_uint("Payer shares before", prior.payer);
        emit log_named_uint("Payer shares after", current.payer);
    }

    function measuredDelivery(S.Invoice memory invoice, Balances memory prior, Balances memory current)
        private
        returns (bytes memory)
    {
        uint8 mode = invoice.terms.mode;
        address[] memory delivered = mode == 0 ? new address[](1) : invoice.assets;
        uint256[] memory amounts = new uint256[](delivered.length);
        if (mode == 0) {
            delivered[0] = address(COMPUTE);
            amounts[0] = current.recipient - prior.recipient;
            require(amounts[0] == SHARE && current.supply == prior.supply, "direct share credit");
            emit log_named_uint("Recipient shares before", prior.recipient);
            emit log_named_uint("Recipient shares after", current.recipient);
        } else {
            require(prior.supply - current.supply == SHARE && prior.recipient == current.recipient, "burn");
            require(delivered.length == 4 && invoice.terms.minimumOut.length == 4, "paid legs");
            for (uint256 i; i < delivered.length; ++i) {
                require(delivered[i] == expectedAssets()[i], "receipt order");
                amounts[i] = current.credits[i] - prior.credits[i];
                require(prior.backing[i] - current.backing[i] == amounts[i], "backing debit");
                require(amounts[i] == expectedPreview()[i] && amounts[i] >= invoice.terms.minimumOut[i], "credit");
                emit log_named_address("Asset", delivered[i]);
                emit log_named_uint("Minimum", invoice.terms.minimumOut[i]);
                emit log_named_uint("Recipient before", prior.credits[i]);
                emit log_named_uint("Recipient after", current.credits[i]);
            }
        }
        return abi.encode(mode, SHARE, delivered, amounts);
    }

    function verifyReceipt(S settlement, uint256 id, bytes memory expectedData, uint256 expectedCount) private {
        SettlementForkVm.Log[] memory logs = FORK_VM.getRecordedLogs();
        uint256 count;
        for (uint256 i; i < logs.length; ++i) {
            SettlementForkVm.Log memory entry = logs[i];
            if (entry.emitter != address(settlement) || entry.topics.length == 0 || entry.topics[0] != PAID) continue;
            ++count;
            require(entry.topics.length == 4 && entry.topics[1] == bytes32(id), "receipt id");
            require(entry.topics[2] == bytes32(uint256(uint160(HOLDER))), "receipt payer");
            require(entry.topics[3] == bytes32(uint256(uint160(RECIPIENT))), "receipt recipient");
            require(keccak256(entry.data) == keccak256(expectedData), "receipt delivery");
        }
        require(count == expectedCount, "receipt count");
    }

    // Warm call measurements in a single Forge test, excluding transaction overhead.
    function reportGas(string memory action, uint256 used) private {
        require(used < HEADER_GAS_LIMIT && used < block.gaslimit, "exceeded block limit");
        emit log_named_uint(action, used);
    }
}

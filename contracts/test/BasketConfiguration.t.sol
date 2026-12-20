// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {SplitSettlementV1 as S} from "../src/SplitSettlementV1.sol";
import {SettlementFixture, MockComposite, MockFactory, MockAsset} from "./SettlementFixture.sol";

contract BasketConfigurationTest is SettlementFixture {
    function testFixedFactoryAndSingleBasket() public {
        require(app.factory() == address(issuer) && app.isSupportedComposite(address(basket)));
        require(!app.isSupportedComposite(address(issuer.create(basket.assets()))));
        address[] memory list = singleton(address(basket));
        VM.expectRevert(S.InvalidFactory.selector);
        new S(address(0), list);
        MockFactory bad = new MockFactory(PAYER);
        VM.expectRevert(S.InvalidFactory.selector);
        new S(address(bad), list);
        VM.expectRevert(S.UnsupportedComposite.selector);
        new S(address(issuer), new address[](0));
        list = new address[](2);
        list[0] = list[1] = address(basket);
        VM.expectRevert(S.UnsupportedComposite.selector);
        new S(address(issuer), list);
        rejectCandidate(address(0));
        rejectCandidate(issuer.implementation());
        rejectCandidate(Clones.clone(issuer.implementation()));
        basket.configure(PAYER, basket.assets());
        rejectCandidate(address(basket));
    }

    function rejectCandidate(address candidate) private {
        VM.expectRevert(S.UnsupportedComposite.selector);
        new S(address(issuer), singleton(candidate));
    }

    function testRejectMalformedBasket() public {
        rejectLegs(new address[](0));
        rejectLegs(singleton(address(0)));
        rejectLegs(singleton(PAYER));
        rejectLegs(singleton(address(basket)));
        address[] memory legs = newLegs(2);
        (legs[0], legs[1]) = (legs[1], legs[0]);
        rejectLegs(legs);
        legs[0] = legs[1];
        rejectLegs(legs);
        rejectLegs(newLegs(17));
    }

    function rejectLegs(address[] memory legs) private {
        basket.configure(address(issuer), legs);
        VM.expectRevert(S.InvalidAssetList.selector);
        new S(address(issuer), singleton(address(basket)));
    }

    function testAssetOrderChangeStopsCreateReplaceAndBothPayments() public {
        S.InvoiceTerms memory next = terms(0, 3);
        uint256 first = app.createInvoice(terms(0, 1));
        uint256 second = app.createInvoice(terms(1, 2));
        address[] memory legs = basket.assets();
        (legs[0], legs[1]) = (legs[1], legs[0]);
        basket.configure(address(issuer), legs);
        VM.expectRevert(S.AssetOrderChanged.selector);
        app.createInvoice(next);
        VM.expectRevert(S.AssetOrderChanged.selector);
        app.replaceInvoice(second, next);
        for (uint256 id = first; id <= second; ++id) {
            VM.prank(PAYER);
            VM.expectRevert(S.AssetOrderChanged.selector);
            app.pay(id);
            require(app.getInvoice(id).status == S.Status.Open);
        }
        require(app.getInvoice(second).assets[0] == legs[1]);
        require(app.invoiceIdFor(address(this), next.clientRef) == 0);
        app.cancelInvoice(second);
    }

    function testOneAndSixteenLegLimits() public {
        settleCount(1);
        settleCount(16);
    }

    function testFuzzValidAssetCount(uint8 seed) public {
        settleCount(1 + seed % 16);
    }

    function settleCount(uint256 n) private {
        address[] memory assets = newLegs(n);
        MockComposite other = issuer.create(assets);
        S payment = new S(address(issuer), singleton(address(other)));
        S.InvoiceTerms memory t = terms(1, 1);
        t.composite = address(other);
        t.shares = 1;
        t.minimumOut = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            t.minimumOut[i] = 1;
        }
        uint256 id = payment.createInvoice(t);
        other.fund(PAYER, 1);
        VM.prank(PAYER);
        require(other.approve(address(payment), 1));
        VM.prank(PAYER);
        payment.pay(id);
        for (uint256 i; i < n; ++i) {
            require(MockAsset(assets[i]).balanceOf(address(this)) == 1);
        }
    }
}

// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Payfold} from "../src/Payfold.sol";
import {ComputeFixture, Token, Factory} from "./ComputeFixture.sol";
import {
    RouteQuoter,
    PathKey,
    QuoteExactParams,
    ExactInputParams,
    UniversalRouter,
    RoutePermit2
} from "./UsdcRouteFork.t.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

interface LendingVm {
    function chainId(uint256 id) external;
    function warp(uint256 timestamp) external;
    function deployCode(string calldata artifact, bytes calldata args) external returns (address);
}

interface PriceFeed {
    function price() external view returns (uint256);
}

abstract contract LendingSnapshot is ComputeFixture {
    Token internal constant USDC = Token(0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65);
    RouteQuoter internal constant QUOTER = RouteQuoter(0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5);

    function setUp() public view override {
        require(block.chainid == 99901 && block.number == 29326150, "Run bash gate0.sh lending");
        address factory = 0x8263E6DA770ee872c48A57E934Fc633f519205ab;
        require(COMPUTE.factory() == factory && Factory(factory).isComposite(address(COMPUTE)), "factory");
        require(COMPUTE.decimals() == 18 && USDC.decimals() == 6, "units");
        address[] memory assets = COMPUTE.assets();
        require(assets.length == 4, "basket size");
        for (uint256 i; i < 4; ++i) {
            require(assets[i] == expectedAssets()[i], "basket order");
        }
    }

    // Reverse Montra's published purchase paths. ANT and MU use Nest dynamic-fee pools.
    function pathFor(address token) internal pure returns (PathKey[] memory path) {
        address[4] memory assets = expectedAssets();
        if (token == assets[1] || token == assets[3]) {
            address hook = token == assets[1]
                ? 0x2Ee5c05815C88f837864E7831B3AdF9680fD3dE3
                : 0xc5Ca6d737d9598a7d5aC3F3d24819675f8503dE3;
            path = new PathKey[](1);
            path[0] = PathKey({
                intermediateCurrency: address(USDC), fee: 8388608, tickSpacing: 50, hooks: hook, hookData: ""
            });
        } else {
            path = new PathKey[](2);
            path[0] = PathKey({
                intermediateCurrency: address(0), fee: 3000, tickSpacing: 60, hooks: address(0), hookData: ""
            });
            path[1] = PathKey({
                intermediateCurrency: address(USDC), fee: 3000, tickSpacing: 60, hooks: address(0), hookData: ""
            });
        }
    }

    function quote(address token, uint256 amount) internal returns (uint256 out) {
        (out,) = QUOTER.quoteExactInput(
            QuoteExactParams({exactCurrency: token, path: pathFor(token), exactAmount: SafeCast.toUint128(amount)})
        );
        require(out > 0, "empty quote");
    }
}

contract ExitDepthTest is LendingSnapshot {
    event Depth(uint256 shares, uint256 directMicroUsdc, uint256 sumOfIndependentQuotes);
    event Leg(address token, uint256 input, uint256 microUsdc);

    function testStockOracleStaleAtSnapshot() public {
        VM.expectRevert(abi.encodeWithSignature("Error(string)", "stale"));
        PriceFeed(0x3f6ef3Ae920AA71119E6dB5c2b8B108a84b8F9Cd).price();
    }

    function testLargeExitHitsSpaceXPoolLimit() public {
        require(quote(address(COMPUTE), 100e18) == 4587795683, "direct stress quote");
        uint256 units = COMPUTE.previewRedeem(100e18)[2];
        bytes32 poolId = keccak256(abi.encode(address(0), expectedAssets()[2], uint24(3000), int24(60), address(0)));
        bytes memory reason = abi.encodeWithSignature("NotEnoughLiquidity(bytes32)", poolId);
        VM.expectRevert(abi.encodeWithSignature("UnexpectedRevertBytes(bytes)", reason));
        QUOTER.quoteExactInput(
            QuoteExactParams({
                exactCurrency: expectedAssets()[2],
                path: pathFor(expectedAssets()[2]),
                exactAmount: SafeCast.toUint128(units)
            })
        );
    }

    function testExitDepth() public {
        address manager = 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1;
        require(QUOTER.poolManager() == manager, "pool manager");
        require(COMPUTE.totalSupply() == 138440001130507553331, "supply");
        require(COMPUTE.balanceOf(manager) == 134650742045123695961, "pool inventory");
        uint256[6] memory sizes = [uint256(1), 2, 5, 10, 20, 40];
        for (uint256 i; i < sizes.length; ++i) {
            uint256 amount = sizes[i] * 1e18;
            uint256[] memory units = COMPUTE.previewRedeem(amount);
            uint256 sum;
            for (uint256 j; j < 4; ++j) {
                address leg = expectedAssets()[j];
                uint256 out = quote(leg, units[j]);
                if (i == 0) emit Leg(leg, units[j], out);
                sum += out;
            }
            emit Depth(sizes[i], quote(address(COMPUTE), amount), sum);
        }
    }
}

// ABI subset from morpho-org/morpho-blue/src/interfaces/IMorpho.sol
struct MarketParams {
    address loanToken;
    address collateralToken;
    address oracle;
    address irm;
    uint256 lltv;
}

interface Blue {
    function createMarket(MarketParams calldata) external;
    function supply(MarketParams calldata, uint256, uint256, address, bytes calldata)
        external
        returns (uint256, uint256);
    function supplyCollateral(MarketParams calldata, uint256, address, bytes calldata) external;
    function borrow(MarketParams calldata, uint256, uint256, address, address) external returns (uint256, uint256);
    function liquidate(MarketParams calldata, address, uint256, uint256, bytes calldata)
        external
        returns (uint256, uint256);
    function position(bytes32, address) external view returns (uint256, uint128, uint128);
}

contract LendingForkTest is LendingSnapshot {
    Blue private constant CORE = Blue(0x8410eD2fCec62F4B314B15697F9c5e5524763A10);
    address private constant IRM = 0x6f462fdda7037Fa5467b205A2ffa0B359fC89C64;
    UniversalRouter private constant ROUTER = UniversalRouter(0xA13f7611115752DEB2B13813BDDE16A5073e4b45);
    RoutePermit2 private constant PERMIT = RoutePermit2(0x000000000022D473030F116dDEE9F6B43aC78BA3);
    address private constant BORROWER = address(0x123456);
    // Synthetic USD per share, scaled by 10^(36 + 6 - 18). Never use for real loans.
    uint256 private syntheticPrice = 50e24;
    bool private stale;

    function price() external view returns (uint256) {
        require(!stale, "stale");
        return syntheticPrice;
    }
    event Redeemed(uint256 microUsdc);
    event Liquidated(uint256 sharesSeized, uint256 paidMicroUsdc, uint256 soldMicroUsdc);

    function sell(Token token, uint256 amount) private returns (uint256 out) {
        out = quote(address(token), amount);
        require(token.approve(address(PERMIT), amount), "permit allowance");
        PERMIT.approve(
            address(token), address(ROUTER), SafeCast.toUint160(amount), SafeCast.toUint48(block.timestamp + 300)
        );
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            ExactInputParams({
                currencyIn: address(token),
                path: pathFor(address(token)),
                minHopPriceX36: new uint256[](0),
                amountIn: SafeCast.toUint128(amount),
                amountOutMinimum: SafeCast.toUint128(out)
            })
        );
        params[1] = abi.encode(address(token), amount);
        params[2] = abi.encode(address(USDC), out);
        bytes[] memory inputs = new bytes[](1);
        // Universal Router V4_SWAP with exact input, SETTLE_ALL and TAKE_ALL.
        inputs[0] = abi.encode(hex"070c0f", params);
        uint256 beforeSale = USDC.balanceOf(address(this));
        ROUTER.execute(hex"10", inputs, block.timestamp + 300);
        require(USDC.balanceOf(address(this)) == beforeSale + out, "sale proceeds");
        require(token.allowance(address(this), address(PERMIT)) == 0, "unused approval");
        (uint160 remaining,,) = PERMIT.allowance(address(this), address(token), address(ROUTER));
        require(remaining == 0, "unused permit");
    }

    function allocate(uint256 amount) private {
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(this), amount), "allocation");
        require(COMPUTE.transferFrom(HOLDER, address(this), amount), "receive");
    }

    function testRedeemAndSell() public {
        allocate(1e18);
        uint256[] memory amounts = COMPUTE.redeem(1e18, address(this), 0, COMPUTE.previewRedeem(1e18));
        uint256 sum;
        for (uint256 i; i < 4; ++i) {
            sum += sell(Token(expectedAssets()[i]), amounts[i]);
        }
        require(sum == 50120721, "sequential exit");
        emit Redeemed(sum);
    }

    LendingVm private constant SIM = LendingVm(address(VM));
    event BasketLiquidation(
        uint256 initialPrice, uint256 stressedPrice, uint256 seized, uint256 paid, uint256[4] credits
    );

    function localPayfold() private returns (Payfold) {
        SIM.chainId(31337);
        address[] memory approved = new address[](1);
        approved[0] = address(COMPUTE);
        return Payfold(SIM.deployCode("Payfold.sol:Payfold", abi.encode(COMPUTE.factory(), approved)));
    }

    function prices() private pure returns (uint64[4] memory) {
        return [uint64(134400000), 138800000, 150700000, 771000000];
    }

    function testLocalReporterBoundaries() public {
        Payfold app = localPayfold();
        uint64 nowAt = SafeCast.toUint64(block.timestamp);
        bytes memory invalid = abi.encodeWithSelector(Payfold.InvalidLocalPrices.selector);
        VM.expectRevert(invalid);
        app.price();
        VM.prank(BORROWER);
        VM.expectRevert(invalid);
        app.setLocalPrices(nowAt, prices());
        VM.expectRevert(invalid);
        app.setLocalPrices(nowAt + 1, prices());
        VM.expectRevert(invalid);
        app.setLocalPrices(nowAt - 1 hours, prices());
        uint64[4] memory broken = prices();
        broken[2] = 0;
        VM.expectRevert(invalid);
        app.setLocalPrices(nowAt, broken);
        app.setLocalPrices(nowAt, prices());
        VM.expectRevert(invalid);
        app.setLocalPrices(nowAt, prices());
        (uint64 observed, uint64[4] memory saved) = app.localPrices();
        require(observed == nowAt && keccak256(abi.encode(saved)) == keccak256(abi.encode(prices())));
        SIM.chainId(99901);
        VM.expectRevert(invalid);
        app.price();
        SIM.warp(nowAt + 1);
        VM.expectRevert(invalid);
        app.setLocalPrices(nowAt + 1, prices());
    }

    function redeemSeizure(uint256 seized) private returns (uint256[4] memory credits) {
        address[4] memory assets = expectedAssets();
        uint256[4] memory beforeLeg;
        for (uint256 i; i < 4; ++i) {
            beforeLeg[i] = Token(assets[i]).balanceOf(address(this));
        }
        uint256[] memory minimums = COMPUTE.previewRedeem(seized);
        uint256[] memory delivered = COMPUTE.redeem(seized, address(this), 0, minimums);
        for (uint256 i; i < 4; ++i) {
            credits[i] = Token(assets[i]).balanceOf(address(this)) - beforeLeg[i];
            require(credits[i] > 0 && credits[i] >= minimums[i] && credits[i] == delivered[i], "in-kind delivery");
        }
    }

    function testPayfoldBasketLiquidationInKind() public {
        Payfold app = localPayfold();
        app.setLocalPrices(SafeCast.toUint64(block.timestamp), prices());
        uint256 initialPrice = app.price();
        require(initialPrice == 49526401046770302585600000, "scale");
        MarketParams memory market = MarketParams(address(USDC), address(COMPUTE), address(app), IRM, 0.385e18);
        CORE.createMarket(market);
        allocate(2e18);
        sell(COMPUTE, 1e18);
        require(USDC.approve(address(CORE), 25e6));
        CORE.supply(market, 25e6, 0, address(this), "");
        require(COMPUTE.approve(address(CORE), 1e18));
        CORE.supplyCollateral(market, 1e18, BORROWER, "");
        VM.prank(BORROWER);
        (, uint256 debtShares) = CORE.borrow(market, 15e6, 0, BORROWER, BORROWER);
        VM.expectRevert(abi.encodeWithSignature("Error(string)", "position is healthy"));
        CORE.liquidate(market, BORROWER, 0, debtShares, "");
        SIM.warp(block.timestamp + 1 hours);
        bytes memory staleReport = abi.encodeWithSelector(Payfold.InvalidLocalPrices.selector);
        VM.expectRevert(staleReport);
        CORE.liquidate(market, BORROWER, 0, debtShares, "");
        VM.prank(BORROWER);
        VM.expectRevert(staleReport);
        CORE.borrow(market, 1, 0, BORROWER, BORROWER);
        app.setLocalPrices(SafeCast.toUint64(block.timestamp), [uint64(96000000), 99000000, 107000000, 550000000]);
        uint256 stressed = app.price();
        require(stressed == 35299226809121644704000000, "stress");
        uint256 beforeCash = USDC.balanceOf(address(this));
        // Exact debt including 51 micro-USDC interest after the pinned hour.
        require(USDC.approve(address(CORE), 15_000_051));
        (uint256 seized, uint256 paid) = CORE.liquidate(market, BORROWER, 0, debtShares, "");
        require(USDC.allowance(address(this), address(CORE)) == 0);
        require(paid == 15_000_051 && beforeCash - USDC.balanceOf(address(this)) == paid, "debit");
        (, uint128 debt, uint128 collateral) = CORE.position(keccak256(abi.encode(market)), BORROWER);
        require(debt == 0 && collateral > 0 && collateral + seized == 1e18, "borrower residual");
        require(seized == 488680873756204390 && COMPUTE.balanceOf(address(this)) == seized, "seized");
        uint256[4] memory credits = redeemSeizure(seized);
        require(COMPUTE.balanceOf(address(this)) == 0, "residue");
        emit BasketLiquidation(initialPrice, stressed, seized, paid, credits);
    }

    function testCreateBorrowAndLiquidate() public {
        require(
            address(CORE).codehash == 0x7c8b03a91fc248f7cace1ebd457b817b9d65873f484ba509bb7f670018c42eb4, "core runtime"
        );
        MarketParams memory market = MarketParams({
            loanToken: address(USDC), collateralToken: address(COMPUTE), oracle: address(this), irm: IRM, lltv: 0.385e18
        });
        CORE.createMarket(market);
        allocate(2e18);
        // Local seed capital for lending and liquidation.
        require(sell(COMPUTE, 1e18) == 50272184, "direct exit");
        require(USDC.approve(address(CORE), 25e6), "seed approval");
        CORE.supply(market, 25e6, 0, address(this), "");
        require(COMPUTE.approve(address(CORE), 1e18), "collateral approval");
        CORE.supplyCollateral(market, 1e18, BORROWER, "");
        uint256 beforeLoan = USDC.balanceOf(BORROWER);
        VM.prank(BORROWER);
        (, uint256 debtShares) = CORE.borrow(market, 15e6, 0, BORROWER, BORROWER);
        require(USDC.balanceOf(BORROWER) == beforeLoan + 15e6, "borrow proceeds");
        require(USDC.approve(address(CORE), 15e6), "repayment approval");
        VM.expectRevert(abi.encodeWithSignature("Error(string)", "position is healthy"));
        CORE.liquidate(market, BORROWER, 0, debtShares, "");
        syntheticPrice = 35e24;
        stale = true;
        VM.expectRevert(abi.encodeWithSignature("Error(string)", "stale"));
        CORE.liquidate(market, BORROWER, 0, debtShares, "");
        stale = false;
        (uint256 seized, uint256 paid) = CORE.liquidate(market, BORROWER, 0, debtShares, "");
        (, uint128 debt, uint128 collateral) = CORE.position(keccak256(abi.encode(market)), BORROWER);
        require(debt == 0 && collateral + seized == 1e18 && paid == 15e6, "liquidation accounting");
        require(
            USDC.allowance(address(this), address(CORE)) == 0 && COMPUTE.allowance(address(this), address(CORE)) == 0,
            "core allowance"
        );
        uint256 proceeds = sell(COMPUTE, seized);
        require(seized == 492857142857142857 && proceeds == 24709746, "seized sale");
        emit Liquidated(seized, paid, proceeds);
    }
}

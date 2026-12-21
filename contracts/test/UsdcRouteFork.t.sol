// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {Registry, Token, ForkVm} from "./ComputeFixture.sol";

struct PathKey {
    address intermediateCurrency;
    uint24 fee;
    int24 tickSpacing;
    address hooks;
    bytes hookData;
}

struct QuoteExactParams {
    address exactCurrency;
    PathKey[] path;
    uint128 exactAmount;
}

struct ExactInputParams {
    address currencyIn;
    PathKey[] path;
    uint256[] minHopPriceX36;
    uint128 amountIn;
    uint128 amountOutMinimum;
}

interface RouteQuoter {
    function quoteExactInput(QuoteExactParams calldata params) external returns (uint256, uint256);
    function poolManager() external view returns (address);
}

interface UniversalRouter {
    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
    function poolManager() external view returns (address);
}

interface RoutePermit2 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
    function allowance(address owner, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);
}

interface RegistryOwnership {
    function owner() external view returns (address);
    function pendingOwner() external view returns (address);
}

interface RegistryOwnerSafe {
    function masterCopy() external view returns (address);
    function getThreshold() external view returns (uint256);
    function getOwners() external view returns (address[] memory);
}

contract UsdcRouteForkTest {
    ForkVm private constant VM = ForkVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Registry private constant REGISTRY = Registry(0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7);
    Token private constant COMPUTE = Token(0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1);
    Token private constant USDC = Token(0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65);
    UniversalRouter private constant ROUTER = UniversalRouter(0xA13f7611115752DEB2B13813BDDE16A5073e4b45);
    RoutePermit2 private constant PERMIT2 = RoutePermit2(0x000000000022D473030F116dDEE9F6B43aC78BA3);
    RouteQuoter private constant QUOTER = RouteQuoter(0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5);
    address private constant POOL_MANAGER = 0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1;
    RegistryOwnerSafe private constant REGISTRY_OWNER = RegistryOwnerSafe(0x21219961aE9c7eBC2733a371d8b1acd66b003cf4);
    address private constant SAFE_SINGLETON = 0x3E5c63644E683549055b9Be8653de26E0B4CD36E;
    bytes32 private constant IMPLEMENTATION_SLOT = bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1);
    bytes32 private constant ADMIN_SLOT = bytes32(uint256(keccak256("eip1967.proxy.admin")) - 1);
    bytes32 private constant BEACON_SLOT = bytes32(uint256(keccak256("eip1967.proxy.beacon")) - 1);
    // Sourcify Ethereum Permit2 match 470861, runtimeBytecode.recompiledBytecode.
    bytes32 private constant COMPILED_PERMIT2_HASH = 0x463331fa7a0d5f07488e42c37b461bb56a822145c161a821fbafe7d4e916b546;
    uint256 private constant CACHED_CHAIN_OFFSET = 6945;
    uint256 private constant CACHED_DOMAIN_OFFSET = 6983;
    address private constant HOLDER = 0x545cdEDE2D7793A88a9D0f2818C01398aa1DFbfF;
    address private constant PAYER = address(0xCAFE);
    uint128 private constant SHARES = 0.04 ether;
    uint128 private constant QUOTED_USDC = 2_071_886;
    bytes1 private constant V4_SWAP = 0x10;
    bytes1 private constant SWAP_EXACT_IN = 0x07;
    bytes1 private constant SETTLE_ALL = 0x0c;
    bytes1 private constant TAKE_ALL = 0x0f;

    error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived);

    function setUp() public view {
        require(block.chainid == 99901 && block.number == 28_803_052, "Run contracts/gate0.sh usdc");
        require(REGISTRY.get("universalRouter") == address(ROUTER), "registry router");
        require(REGISTRY.get("permit2") == address(PERMIT2), "registry Permit2");
        require(REGISTRY.get("quoter") == address(QUOTER), "registry quoter");
        require(REGISTRY.get("poolManager") == POOL_MANAGER, "registry pool manager");
        require(ROUTER.poolManager() == POOL_MANAGER && QUOTER.poolManager() == POOL_MANAGER, "pool manager");
        require(
            address(ROUTER).codehash == 0x1a7af429c3883cbf53ec7e54fad35a99232faffe04505efb971a799a993ca6a8,
            "router runtime"
        );
        require(
            address(PERMIT2).codehash == 0xecc8810a534829aab9326a3f868a21ed05f1c62b57dcc82429c8a78b3a27cfdc,
            "Permit2 runtime"
        );
        require(COMPUTE.decimals() == 18 && USDC.decimals() == 6, "token units");
    }

    function testRegistryOwnershipAndRouteDependencyIdentity() public view {
        RegistryOwnership ownership = RegistryOwnership(address(REGISTRY));
        require(ownership.owner() == address(REGISTRY_OWNER), "registry owner");
        require(ownership.pendingOwner() == address(0), "registry pending owner");
        require(REGISTRY_OWNER.masterCopy() == SAFE_SINGLETON, "owner singleton");
        require(REGISTRY_OWNER.getThreshold() == 2 && REGISTRY_OWNER.getOwners().length == 3, "owner quorum");
        require(
            address(REGISTRY).codehash == 0xb74617829f4458f3229b6d49d92c4eb3863905aeb46df139c4c8d2fb8819163b,
            "registry runtime"
        );
        require(
            address(QUOTER).codehash == 0x469aa0c619f9e32d2e75aaf4e6d86c2d3ddeb43349936a912b4e0bd49fef7e9f,
            "quoter runtime"
        );
        require(
            POOL_MANAGER.codehash == 0xbb5fb2091cfd38e71f56d14a2b6b5e71a22ac2b8e5881faa422ccf92b40df7a1,
            "pool manager runtime"
        );
        address[5] memory dependencies =
            [address(REGISTRY), address(ROUTER), address(PERMIT2), address(QUOTER), POOL_MANAGER];
        for (uint256 i = 0; i < dependencies.length; ++i) {
            address target = dependencies[i];
            require(VM.load(target, IMPLEMENTATION_SLOT) == bytes32(0), "EIP-1967 implementation slot");
            require(VM.load(target, ADMIN_SLOT) == bytes32(0), "EIP-1967 admin slot");
            require(VM.load(target, BEACON_SLOT) == bytes32(0), "EIP-1967 beacon slot");
        }
    }

    function testPermit2MatchesVerifiedBuildWithElysiumImmutables() public view {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,uint256 chainId,address verifyingContract)"),
                keccak256("Permit2"),
                block.chainid,
                address(PERMIT2)
            )
        );
        require(PERMIT2.DOMAIN_SEPARATOR() == domain, "Permit2 domain");

        bytes memory runtime = address(PERMIT2).code;
        require(runtime.length == 9152, "Permit2 runtime size");
        bytes32 chain = bytes32(block.chainid);
        // Solidity emits zero words at both immutable references before deployment.
        for (uint256 i = 0; i < 32; ++i) {
            require(runtime[CACHED_CHAIN_OFFSET + i] == chain[i], "embedded chain ID");
            require(runtime[CACHED_DOMAIN_OFFSET + i] == domain[i], "embedded domain");
            runtime[CACHED_CHAIN_OFFSET + i] = 0;
            runtime[CACHED_DOMAIN_OFFSET + i] = 0;
        }
        require(keccak256(runtime) == COMPILED_PERMIT2_HASH, "Permit2 compiled runtime");
    }

    function _prepareSwap() private {
        // Provision a distinct test wallet inside the fork by pulling exactly its test allocation.
        VM.prank(HOLDER);
        require(COMPUTE.approve(address(this), SHARES), "test allocation approval");
        require(COMPUTE.transferFrom(HOLDER, PAYER, SHARES), "test allocation transfer");
        VM.prank(PAYER);
        require(COMPUTE.approve(address(PERMIT2), SHARES), "exact ERC-20 approval");
        VM.prank(PAYER);
        // forge-lint: disable-next-line(unsafe-typecast)
        PERMIT2.approve(address(COMPUTE), address(ROUTER), SHARES, uint48(block.timestamp + 300));
    }

    function _path() private pure returns (PathKey[] memory path) {
        path = new PathKey[](2);
        path[0] =
            PathKey({intermediateCurrency: address(0), fee: 3000, tickSpacing: 60, hooks: address(0), hookData: ""});
        path[1] =
            PathKey({intermediateCurrency: address(USDC), fee: 3000, tickSpacing: 60, hooks: address(0), hookData: ""});
    }

    function _quote() private {
        (uint256 amount,) = QUOTER.quoteExactInput(
            QuoteExactParams({exactCurrency: address(COMPUTE), path: _path(), exactAmount: SHARES})
        );
        require(amount == QUOTED_USDC, "pinned quote");
    }

    function _swap(uint128 minimum) private {
        bytes[] memory params = new bytes[](3);
        params[0] = abi.encode(
            ExactInputParams({
                currencyIn: address(COMPUTE),
                path: _path(),
                minHopPriceX36: new uint256[](0),
                amountIn: SHARES,
                amountOutMinimum: minimum
            })
        );
        params[1] = abi.encode(address(COMPUTE), uint256(SHARES));
        params[2] = abi.encode(address(USDC), uint256(minimum));
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(abi.encodePacked(SWAP_EXACT_IN, SETTLE_ALL, TAKE_ALL), params);
        VM.prank(PAYER);
        ROUTER.execute(abi.encodePacked(V4_SWAP), inputs, block.timestamp + 300);
    }

    function _balances() private view returns (uint256[6] memory) {
        return [
            COMPUTE.balanceOf(PAYER),
            USDC.balanceOf(PAYER),
            COMPUTE.balanceOf(address(ROUTER)),
            USDC.balanceOf(address(ROUTER)),
            address(ROUTER).balance,
            PAYER.balance
        ];
    }

    function _allowances() private view returns (uint256 erc20, uint160 permit) {
        erc20 = COMPUTE.allowance(PAYER, address(PERMIT2));
        (permit,,) = PERMIT2.allowance(PAYER, address(COMPUTE), address(ROUTER));
    }

    function testExactInputMatchesQuoteAndConsumesBothAllowances() public {
        _prepareSwap();
        _quote();
        uint256[6] memory beforeSwap = _balances();
        _swap(QUOTED_USDC);
        uint256[6] memory afterSwap = _balances();
        require(beforeSwap[0] - afterSwap[0] == SHARES, "Compute debit");
        require(afterSwap[1] - beforeSwap[1] == QUOTED_USDC, "USDC credit");
        for (uint256 i = 2; i < afterSwap.length; ++i) {
            require(afterSwap[i] == beforeSwap[i], "unexpected residue or HYPE movement");
        }
        (uint256 erc20, uint160 permit) = _allowances();
        require(erc20 == 0 && permit == 0, "residual allowance");
    }

    function testMinimumOneRawUnitAboveQuoteRollsBack() public {
        _prepareSwap();
        _quote();
        uint256[6] memory beforeSwap = _balances();
        VM.expectRevert(abi.encodeWithSelector(V4TooLittleReceived.selector, QUOTED_USDC + 1, QUOTED_USDC));
        _swap(QUOTED_USDC + 1);
        require(keccak256(abi.encode(_balances())) == keccak256(abi.encode(beforeSwap)), "balance changed on revert");
        (uint256 erc20, uint160 permit) = _allowances();
        require(erc20 == SHARES && permit == SHARES, "prior approvals changed");
    }
}

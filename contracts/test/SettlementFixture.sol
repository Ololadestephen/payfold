// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {SplitSettlementV1 as S} from "../src/SplitSettlementV1.sol";

interface TestVm {
    function snapshotState() external returns (uint256);
    function revertToState(uint256 snapshot) external returns (bool);
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function roll(uint256 height) external;
    function expectRevert(bytes4 selector) external;
    function expectRevert(bytes calldata data) external;
    function expectEmit(address emitter) external;
}

contract MockAsset is ERC20 {
    constructor() ERC20("Test asset", "LEG") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockComposite is ERC20 {
    address public factory;
    address[] internal legs;

    constructor() ERC20("Test basket", "TEST") {}

    function configure(address issuer, address[] memory assets_) external {
        factory = issuer;
        legs = assets_;
    }

    function assets() external view returns (address[] memory) {
        return legs;
    }

    function redeem(uint256 shares, address to, uint256 skipMask, uint256[] calldata floors)
        external
        virtual
        returns (uint256[] memory amounts)
    {
        require(skipMask == 0 && floors.length == legs.length);
        _burn(msg.sender, shares);
        amounts = new uint256[](legs.length);
        for (uint256 i; i < legs.length; ++i) {
            require(shares >= floors[i], "below floor");
            MockAsset(legs[i]).mint(to, shares);
            amounts[i] = shares;
        }
    }

    function fund(address account, uint256 amount) external {
        _mint(account, amount);
    }
}

contract MockFactory {
    address public immutable IMPLEMENTATION;
    mapping(address => bool) public isComposite;

    constructor(address logic) {
        IMPLEMENTATION = logic;
    }

    function implementation() external view returns (address) {
        return IMPLEMENTATION;
    }

    function create(address[] memory assets) external returns (MockComposite result) {
        result = MockComposite(Clones.clone(IMPLEMENTATION));
        result.configure(address(this), assets);
        isComposite[address(result)] = true;
    }
}

abstract contract SettlementFixture {
    TestVm internal constant VM = TestVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant PAYER = address(0xBEEF);
    MockFactory internal issuer;
    MockComposite internal basket;
    S internal app;

    function setUp() public virtual {
        issuer = new MockFactory(address(new MockComposite()));
        basket = issuer.create(newLegs(2));
        app = new S(address(issuer), singleton(address(basket)));
        basket.fund(PAYER, 1e24);
    }

    function singleton(address entry) internal pure returns (address[] memory list) {
        list = new address[](1);
        list[0] = entry;
    }

    function newLegs(uint256 count) internal returns (address[] memory list) {
        list = new address[](count);
        for (uint256 i; i < count; ++i) {
            address next = address(new MockAsset());
            uint256 j = i;
            while (j > 0 && list[j - 1] > next) {
                list[j] = list[j - 1];
                --j;
            }
            list[j] = next;
        }
    }

    function terms(uint8 mode, uint256 ref) internal view returns (S.InvoiceTerms memory t) {
        t.composite = address(basket);
        t.shares = 100;
        t.mode = mode;
        t.expiresAt = uint64(block.timestamp + 1 days);
        t.clientRef = bytes32(ref);
        t.minimumOut = new uint256[](mode == 1 ? 2 : 0);
        for (uint256 i; i < t.minimumOut.length; ++i) {
            t.minimumOut[i] = 100;
        }
    }
}

// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.26;

// ABI subset from https://composites.montramarkets.xyz/docs/integrate
interface Registry {
    function get(bytes32 key) external view returns (address);
}

interface Factory {
    function implementation() external view returns (address);
    function isComposite(address candidate) external view returns (bool);
    function indexOf(address candidate) external view returns (uint256);
}

interface Beacon {
    function implementation() external view returns (address);
    function owner() external view returns (address);
}

interface Token {
    function balanceOf(address account) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function decimals() external view returns (uint8);
    function symbol() external view returns (string memory);
}

interface Composite is Token {
    error UnderMin(address asset, uint256 amount, uint256 min);

    function previewMint(uint256 shares) external view returns (uint256[] memory);
    function mint(uint256 shares, address to, uint256[] calldata maxIn) external returns (uint256[] memory);
    function redeem(uint256 shares, address to, uint256 skipMask, uint256[] calldata minOut)
        external
        returns (uint256[] memory);
    function factory() external view returns (address);
    function name() external view returns (string memory);
    function totalSupply() external view returns (uint256);
    function claimMask() external view returns (uint256);
    function assets() external view returns (address[] memory);
    function previewRedeem(uint256 shares) external view returns (uint256[] memory);
}

interface ForkVm {
    function prank(address sender) external;
    function expectRevert(bytes calldata reason) external;
    function load(address target, bytes32 slot) external view returns (bytes32);
}

abstract contract ComputeFixture {
    ForkVm internal constant VM = ForkVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Composite internal constant COMPUTE = Composite(0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1);
    // Existing holder from Montra's public holders API. Only impersonated in Forge.
    address internal constant HOLDER = 0x545cdEDE2D7793A88a9D0f2818C01398aa1DFbfF;
    uint256 internal constant SHARE = 1e18;

    function setUp() public view virtual {
        require(block.chainid == 99901 && block.number == 28_273_272, "Run contracts/gate0.sh");
    }

    function expectedAssets() internal pure returns (address[4] memory) {
        return [
            0x11265018bF2d5a99fb71EFaE73aD670203C1dF44,
            0x529F5B123D6782f0A09f59587Bc87D86aDC65652,
            0x8264c91CedFE6CC078116083d5a3e198c16B1898,
            0x85854E22a602FFF395240d0739D42E51f542018a
        ];
    }

    function expectedPreview() internal pure returns (uint256[4] memory) {
        return [uint256(116185928011683799), 7716390, 8794266, 1290234];
    }
}

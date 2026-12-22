import {
  encodeAbiParameters,
  keccak256,
  parseAbi,
  parseAbiParameters,
  toHex,
  concatHex,
  type Address,
} from "viem";
export const pin = 29326150n;
export const pinHash =
  "0xfefdbdbdecd916d476ddeb8c619abf0d2d16ac1fc14501d82b65e42ed79534ca";
export const core = "0x8410eD2fCec62F4B314B15697F9c5e5524763A10";
export const coreHash =
  "0x7c8b03a91fc248f7cace1ebd457b817b9d65873f484ba509bb7f670018c42eb4";
export const irm = "0x6f462fdda7037Fa5467b205A2ffa0B359fC89C64";
export const usdc = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
export const compute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
export const price = 50n;
export const lltv = 385000000000000000n;
// Local Anvil fixture only. PUSH32 price, MSTORE at offset zero, return 32 bytes.
export const oracleCode = concatHex([
  "0x7f",
  toHex(price * 10n ** 24n, { size: 32 }),
  "0x60005260206000f3",
]);
export function marketFor(oracle: Address) {
  const params = {
    loanToken: usdc,
    collateralToken: compute,
    oracle,
    irm,
    lltv,
  } as const;
  const id = keccak256(
    encodeAbiParameters(
      parseAbiParameters("address,address,address,address,uint256"),
      [usdc, compute, oracle, irm, lltv],
    ),
  );
  return { params, id };
}
export const blue = parseAbi([
  "struct MarketParams {address loanToken; address collateralToken; address oracle; address irm; uint256 lltv;}",
  "function createMarket(MarketParams marketParams)",
  "function position(bytes32 id,address user) view returns (uint256 supplyShares,uint128 borrowShares,uint128 collateral)",
  "function market(bytes32 id) view returns (uint128 totalSupplyAssets,uint128 totalSupplyShares,uint128 totalBorrowAssets,uint128 totalBorrowShares,uint128 lastUpdate,uint128 fee)",
  "function supply(MarketParams marketParams,uint256 assets,uint256 shares,address onBehalf,bytes data) returns(uint256,uint256)",
  "function withdraw(MarketParams marketParams,uint256 assets,uint256 shares,address onBehalf,address receiver) returns(uint256,uint256)",
  "function supplyCollateral(MarketParams marketParams,uint256 assets,address onBehalf,bytes data)",
  "function withdrawCollateral(MarketParams marketParams,uint256 assets,address onBehalf,address receiver)",
  "function borrow(MarketParams marketParams,uint256 assets,uint256 shares,address onBehalf,address receiver) returns(uint256,uint256)",
  "function repay(MarketParams marketParams,uint256 assets,uint256 shares,address onBehalf,bytes data) returns(uint256,uint256)",
]);
export const rateAbi = parseAbi([
  "struct MarketParams {address loanToken; address collateralToken; address oracle; address irm; uint256 lltv;}",
  "struct Market {uint128 totalSupplyAssets; uint128 totalSupplyShares; uint128 totalBorrowAssets; uint128 totalBorrowShares; uint128 lastUpdate; uint128 fee;}",
  "function borrowRateView(MarketParams marketParams,Market market) view returns(uint256)",
]);

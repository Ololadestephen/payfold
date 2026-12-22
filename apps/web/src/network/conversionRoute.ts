import {
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";

export const conversionPin = 28_803_052n;
export const conversionPinHash =
  "0xd20813ac15184481904956dd023926fcc30a67680e3e455c20f21a2153e07996";
export const conversionCompute = "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1";
export const conversionUsdc = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
export const conversionRegistry = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
export const conversionDependencies = {
  universalRouter: [
    "0xA13f7611115752DEB2B13813BDDE16A5073e4b45",
    "0x1a7af429c3883cbf53ec7e54fad35a99232faffe04505efb971a799a993ca6a8",
  ],
  permit2: [
    "0x000000000022D473030F116dDEE9F6B43aC78BA3",
    "0xecc8810a534829aab9326a3f868a21ed05f1c62b57dcc82429c8a78b3a27cfdc",
  ],
  quoter: [
    "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5",
    "0x469aa0c619f9e32d2e75aaf4e6d86c2d3ddeb43349936a912b4e0bd49fef7e9f",
  ],
  poolManager: [
    "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1",
    "0xbb5fb2091cfd38e71f56d14a2b6b5e71a22ac2b8e5881faa422ccf92b40df7a1",
  ],
} as const;
export const [conversionRouter] = conversionDependencies.universalRouter;
export const [conversionPermit2] = conversionDependencies.permit2;
export const [conversionQuoter] = conversionDependencies.quoter;
export const maxConversionShares = (1n << 128n) - 1n;

function hop(intermediateCurrency: Address) {
  return {
    intermediateCurrency,
    fee: 3000,
    tickSpacing: 60,
    hooks: zeroAddress,
    hookData: "0x" as const,
  };
}
export const conversionPath = [hop(zeroAddress), hop(conversionUsdc)];
export const purchasePath = [hop(conversionCompute)];
export const referencePath = [hop(conversionUsdc)];
const pathKey =
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }";
export const conversionQuoteAbi = parseAbi([
  pathKey,
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactInput(QuoteExactParams params) returns (uint256, uint256)",
]);
export const conversionSwapAbi = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
  "error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)",
]);
export const conversionPermitAbi = parseAbi([
  "function approve(address token,address spender,uint160 amount,uint48 expiration)",
  "function allowance(address owner,address token,address spender) view returns (uint160,uint48,uint48)",
]);
export const conversionRegistryAbi = parseAbi([
  "function get(bytes32 key) view returns (address)",
]);
const swapParams = parseAbi([
  pathKey,
  "struct ExactInputParams { address currencyIn; PathKey[] path; uint256[] minHopPriceX36; uint128 amountIn; uint128 amountOutMinimum; }",
  "function params(ExactInputParams value)",
])[0].inputs;
const settleTakeParams = [{ type: "address" }, { type: "uint256" }] as const;

function exactInput(
  currencyIn: Address,
  path: typeof conversionPath,
  amountIn: bigint,
  floor: bigint,
  deadline: bigint,
) {
  const swap = encodeAbiParameters(swapParams, [
    {
      currencyIn,
      path,
      minHopPriceX36: [],
      amountIn,
      amountOutMinimum: floor,
    },
  ]);
  const settle = encodeAbiParameters(settleTakeParams, [currencyIn, amountIn]);
  const take = encodeAbiParameters(settleTakeParams, [
    path[path.length - 1].intermediateCurrency,
    floor,
  ]);
  // V4_SWAP wraps SWAP_EXACT_IN, SETTLE_ALL and TAKE_ALL. TAKE_ALL pays the caller.
  const input = encodeAbiParameters(
    [{ type: "bytes" }, { type: "bytes[]" }],
    ["0x070c0f", [swap, settle, take]],
  );
  return ["0x10", [input], deadline] as const;
}

export function swapArguments(shares: bigint, floor: bigint, deadline: bigint) {
  return exactInput(conversionCompute, conversionPath, shares, floor, deadline);
}

export type PurchaseTerms = { value: bigint; floor: bigint; deadline: bigint };
export function purchaseCall({ value, floor, deadline }: PurchaseTerms) {
  if (value <= 0n || floor <= 0n || deadline <= 0n)
    throw Error("Invalid purchase terms.");
  return {
    to: conversionRouter,
    value,
    data: encodeFunctionData({
      abi: conversionSwapAbi,
      functionName: "execute",
      args: exactInput(zeroAddress, purchasePath, value, floor, deadline),
    }),
  };
}

export type ConversionStep =
  | { kind: "approve"; shares: bigint }
  | { kind: "revoke"; shares: bigint }
  | { kind: "grant"; shares: bigint; expires: number }
  | { kind: "revokeGrant"; shares: bigint; expires: number }
  | { kind: "swap"; shares: bigint; floor: bigint; expires: number };

export function conversionCall(step: ConversionStep): {
  to: Address;
  data: Hex;
} {
  switch (step.kind) {
    case "approve":
    case "revoke":
      return {
        to: conversionCompute,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: "approve",
          args: [conversionPermit2, step.shares],
        }),
      };
    case "grant":
    case "revokeGrant":
      return {
        to: conversionPermit2,
        data: encodeFunctionData({
          abi: conversionPermitAbi,
          functionName: "approve",
          args: [
            conversionCompute,
            conversionRouter,
            step.shares,
            step.expires,
          ],
        }),
      };
    case "swap":
      return {
        to: conversionRouter,
        data: encodeFunctionData({
          abi: conversionSwapAbi,
          functionName: "execute",
          args: swapArguments(step.shares, step.floor, BigInt(step.expires)),
        }),
      };
    default:
      throw Error("Unknown conversion step.");
  }
}

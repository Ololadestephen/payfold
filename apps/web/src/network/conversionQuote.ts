import {
  createPublicClient,
  encodeAbiParameters,
  erc20Abi,
  http,
  keccak256,
  parseAbi,
  stringToHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import endpoints from "./montra-endpoints.json" with { type: "json" };

const chainId = 99901;
const usdc: Address = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
export const usdcDecimals = 6;
const usdcPool =
  "0xb3032695ffb0a66e6342876dd2386835471466cb2bb70f341947d98a69e265cc";
const registry = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
const observedPool =
  "0xb23e12258f949cb4a64c9ac7b85fbd6b51eedc5e7df0c39a06e0aa2e0ea6eb36";
type PoolKey = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};

const poolKey: PoolKey = {
  currency0: zeroAddress,
  currency1: "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1",
  fee: 3000,
  tickSpacing: 60,
  hooks: zeroAddress,
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

const usdcPoolKey = { ...poolKey, currency1: usdc };
const registryAbi = parseAbi([
  "function get(bytes32 key) view returns (address)",
]);
const quoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
  "struct PathKey { address intermediateCurrency; uint24 fee; int24 tickSpacing; address hooks; bytes hookData; }",
  "struct QuoteExactParams { address exactCurrency; PathKey[] path; uint128 exactAmount; }",
  "function quoteExactInput(QuoteExactParams params) returns (uint256 amountOut, uint256 gasEstimate)",
  "function poolManager() view returns (address)",
]);
const client = createPublicClient({
  transport: http(endpoints.marketRpc, {
    timeout: 15_000,
    retryCount: 0,
    fetchOptions: {
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    },
  }),
});

function keyId(key: PoolKey) {
  return keccak256(
    encodeAbiParameters(
      ["address", "address", "uint24", "int24", "address"].map((type) => ({
        type,
      })),
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

type QuoteRequest = {
  address: Address;
  abi: typeof quoterAbi;
  blockNumber: bigint;
};

async function quoteSingle(
  quoteRequest: QuoteRequest,
  pool: PoolKey,
  zeroForOne: boolean,
  exactAmount: bigint,
) {
  const { result } = await client.simulateContract({
    ...quoteRequest,
    functionName: "quoteExactInputSingle",
    args: [{ poolKey: pool, zeroForOne, exactAmount, hookData: "0x" }],
  });
  check(result[0] > 0n, "Quote returned no output");
  return result;
}

function hop({ fee, tickSpacing, hooks }: PoolKey, intermediateCurrency: Hex) {
  return {
    intermediateCurrency,
    fee,
    tickSpacing,
    hooks,
    hookData: "0x" as const,
  };
}

async function quoteUsdc(
  quoteRequest: QuoteRequest,
  exactAmount: bigint,
  hypeAmount: bigint,
) {
  const {
    result: [out, gasEstimate],
  } = await client.simulateContract({
    ...quoteRequest,
    functionName: "quoteExactInput",
    args: [
      {
        exactCurrency: poolKey.currency1,
        path: [hop(poolKey, zeroAddress), hop(usdcPoolKey, usdc)],
        exactAmount,
      },
    ],
  });
  const [separate] = await quoteSingle(
    quoteRequest,
    usdcPoolKey,
    true,
    hypeAmount,
  );
  check(out === separate, "Combined and separate quotes disagree");
  return {
    usdcOut: out,
    pathQuoterGasUnits: gasEstimate,
  };
}

function registryAddress(blockNumber: bigint, key: string) {
  return client.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "get",
    args: [stringToHex(key, { size: 32 })],
    blockNumber,
  });
}

async function quote(
  quoteRequest: QuoteRequest,
  withUsdc: boolean,
  exactAmount: bigint,
) {
  const [hypeOut, quoterGasUnits] = await quoteSingle(
    quoteRequest,
    poolKey,
    false,
    exactAmount,
  );
  return {
    hypeOut,
    quoterGasUnits,
    ...(withUsdc ? await quoteUsdc(quoteRequest, exactAmount, hypeOut) : {}),
  };
}

async function confirmBlock(blockNumber: bigint, hash: Hex) {
  check(
    (await client.getBlock({ blockNumber })).hash === hash,
    "Market quote block changed.",
  );
}

export async function openConversionMarket(withUsdc = true) {
  const [chain, head] = await Promise.all([
    client.getChainId(),
    client.getBlock(),
  ]);
  check(chain === chainId, "Unexpected market chain.");
  const blockNumber = head.number;
  const [quoter, poolManager] = await Promise.all([
    registryAddress(blockNumber, "quoter"),
    registryAddress(blockNumber, "poolManager"),
  ]);
  check(
    quoter !== zeroAddress && poolManager !== zeroAddress,
    "Market registry unavailable.",
  );
  check(
    (await client.readContract({
      address: quoter,
      abi: quoterAbi,
      functionName: "poolManager",
      blockNumber,
    })) === poolManager,
    "Registry quoter targets a different pool manager",
  );

  const poolId = keyId(poolKey);
  check(poolId === observedPool, "Unexpected Compute/HYPE market");
  if (withUsdc) {
    check(keyId(usdcPoolKey) === usdcPool, "Unexpected HYPE/USDC market");
    const decimals = await client.readContract({
      address: usdc,
      abi: erc20Abi,
      functionName: "decimals",
      blockNumber,
    });
    check(decimals === usdcDecimals, "Unexpected USDC decimals");
  }
  const quoteRequest = { address: quoter, abi: quoterAbi, blockNumber };

  return {
    chainId,
    block: blockNumber,
    blockHash: head.hash,
    timestamp: head.timestamp,
    poolId,
    quoter,
    poolManager,
    ...(withUsdc ? { usdc, usdcPoolId: usdcPool } : {}),
    quote: quote.bind(null, quoteRequest, withUsdc),
    confirmBlock: confirmBlock.bind(null, blockNumber, head.hash),
  };
}

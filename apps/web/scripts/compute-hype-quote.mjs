import assert from "node:assert/strict";
import {
  createPublicClient,
  encodeAbiParameters,
  erc20Abi,
  formatEther,
  formatUnits,
  http,
  keccak256,
  parseAbi,
  parseEther,
  stringToHex,
  zeroAddress,
} from "viem";

const chainId = 99901;
const withUsdc = process.argv.includes("--usdc");
assert(
  process.argv.slice(2).every((arg) => arg === "--usdc"),
  "Only --usdc is supported.",
);
const usdc = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
const usdcDecimals = 6;
const usdcPool =
  "0xb3032695ffb0a66e6342876dd2386835471466cb2bb70f341947d98a69e265cc";
const registry = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7";
const observedPool =
  "0xb23e12258f949cb4a64c9ac7b85fbd6b51eedc5e7df0c39a06e0aa2e0ea6eb36";
const poolKey = {
  currency0: zeroAddress,
  currency1: "0x78dcC3CD151357FAf207bdc126BeF46ef5D01df1",
  fee: 3000,
  tickSpacing: 60,
  hooks: zeroAddress,
};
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
  transport: http("https://rpc.elysium.kinetiq.xyz", {
    timeout: 15_000,
    retryCount: 0,
    fetchOptions: { redirect: "error" },
  }),
});

const [chain, head] = await Promise.all([
  client.getChainId(),
  client.getBlock(),
]);
assert.equal(chain, chainId);
const blockNumber = head.number;
const registryAddress = (key) =>
  client.readContract({
    address: registry,
    abi: registryAbi,
    functionName: "get",
    args: [stringToHex(key, { size: 32 })],
    blockNumber,
  });
const [quoter, poolManager] = await Promise.all([
  registryAddress("quoter"),
  registryAddress("poolManager"),
]);
assert.notEqual(quoter, zeroAddress);
assert.notEqual(poolManager, zeroAddress);
assert.equal(
  await client.readContract({
    address: quoter,
    abi: quoterAbi,
    functionName: "poolManager",
    blockNumber,
  }),
  poolManager,
  "Registry quoter targets a different pool manager",
);

function keyId(key) {
  return keccak256(
    encodeAbiParameters(
      ["address", "address", "uint24", "int24", "address"].map((type) => ({
        type,
      })),
      [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
    ),
  );
}

const poolId = keyId(poolKey);
assert.equal(poolId, observedPool, "Unexpected Compute/HYPE market");
if (withUsdc) {
  assert.equal(keyId(usdcPoolKey), usdcPool, "Unexpected HYPE/USDC market");
  const decimals = await client.readContract({
    address: usdc,
    abi: erc20Abi,
    functionName: "decimals",
    blockNumber,
  });
  assert.equal(decimals, usdcDecimals, "Unexpected USDC decimals");
}
const quoteRequest = { address: quoter, abi: quoterAbi, blockNumber };

async function quoteSingle(pool, zeroForOne, exactAmount) {
  const { result } = await client.simulateContract({
    ...quoteRequest,
    functionName: "quoteExactInputSingle",
    args: [{ poolKey: pool, zeroForOne, exactAmount, hookData: "0x" }],
  });
  assert(result[0] > 0n, "Quote returned no output");
  return result;
}

function hop({ fee, tickSpacing, hooks }, intermediateCurrency) {
  return { intermediateCurrency, fee, tickSpacing, hooks, hookData: "0x" };
}

async function quoteUsdc(exactAmount, hypeAmount) {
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
  const [separate] = await quoteSingle(usdcPoolKey, true, hypeAmount);
  assert.equal(out, separate, "Combined and separate quotes disagree");
  return {
    usdcOut: formatUnits(out, usdcDecimals),
    pathQuoterGasUnits: gasEstimate.toString(),
  };
}

const quotes = [];
for (const input of ["0.01", "0.04", "1", "10"]) {
  const exactAmount = parseEther(input);
  const [out, gasEstimate] = await quoteSingle(poolKey, false, exactAmount);
  quotes.push({
    computeIn: input,
    hypeOut: formatEther(out),
    quoterGasUnits: gasEstimate.toString(),
    ...(withUsdc ? await quoteUsdc(exactAmount, out) : {}),
  });
}
assert.equal((await client.getBlock({ blockNumber })).hash, head.hash);
console.log(
  JSON.stringify(
    {
      chainId,
      block: blockNumber.toString(),
      blockHash: head.hash,
      poolId,
      quoter,
      poolManager,
      ...(withUsdc ? { usdc, usdcPoolId: usdcPool } : {}),
      quotes,
    },
    null,
    2,
  ),
);

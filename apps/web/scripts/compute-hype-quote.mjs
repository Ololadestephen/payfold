import assert from "node:assert/strict";
import {
  createPublicClient,
  encodeAbiParameters,
  formatEther,
  http,
  keccak256,
  parseAbi,
  parseEther,
  stringToHex,
  zeroAddress,
} from "viem";

const chainId = 99901;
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
const registryAbi = parseAbi([
  "function get(bytes32 key) view returns (address)",
]);
const quoterAbi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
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

const poolId = keccak256(
  encodeAbiParameters(
    ["address", "address", "uint24", "int24", "address"].map((type) => ({
      type,
    })),
    Object.values(poolKey),
  ),
);
assert.equal(poolId, observedPool, "Unexpected direct market");
const quotes = [];
for (const input of ["0.01", "0.04", "1", "10"]) {
  const {
    result: [out, gasEstimate],
  } = await client.simulateContract({
    address: quoter,
    abi: quoterAbi,
    functionName: "quoteExactInputSingle",
    args: [
      {
        poolKey,
        zeroForOne: false,
        exactAmount: parseEther(input),
        hookData: "0x",
      },
    ],
    blockNumber,
  });
  assert(out > 0n, "Quote returned no HYPE");
  quotes.push({
    computeIn: input,
    hypeOut: formatEther(out),
    quoterGasUnits: gasEstimate.toString(),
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
      quotes,
    },
    null,
    2,
  ),
);

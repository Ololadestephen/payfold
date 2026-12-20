// Read-only observation of the documented public Elysium RPC URLs.
import { createPublicClient, http, isHash, zeroHash } from "viem";

const endpoints = [
  "https://rpc.elysium.kinetiq.xyz",
  "https://rpc.montramarkets.xyz",
];
const expectedChain = 99901;
const tags = ["latest", "safe", "finalized"];

function describe(error) {
  return error.details ?? error.shortMessage ?? error.message ?? String(error);
}

async function observe(url) {
  const client = createPublicClient({
    transport: http(url, { retryCount: 0, timeout: 12_000 }),
  });
  let chainId;
  try {
    chainId = await client.getChainId();
  } catch (error) {
    return { url, error: describe(error) };
  }
  if (chainId !== expectedChain)
    return { url, chainId, error: "Unexpected Elysium chain ID" };

  const headers = await Promise.all(
    tags.map(async (blockTag) => {
      try {
        const block = await client.getBlock({ blockTag });
        if (
          block.number === null ||
          !isHash(block.hash) ||
          block.hash === zeroHash
        )
          return { blockTag, error: "Invalid block header" };
        return {
          blockTag,
          number: block.number.toString(),
          hash: block.hash,
          timestamp: block.timestamp.toString(),
        };
      } catch (error) {
        return { blockTag, error: describe(error) };
      }
    }),
  );
  return { url, chainId, headers };
}

const sampledAt = new Date().toISOString();
const observations = await Promise.all(endpoints.map(observe));
console.log(JSON.stringify({ sampledAt, observations }, null, 2));
if (
  observations.some(
    ({ error, headers }) => error || headers.some((header) => header.error),
  )
)
  process.exitCode = 1;

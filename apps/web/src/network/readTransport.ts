import { http } from "viem";

const reads = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getLogs",
  "eth_getBalance",
  "eth_getCode",
  "eth_getStorageAt",
  "eth_call",
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_getTransactionCount",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
]);
const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function throttled(error: unknown) {
  return (
    error instanceof Error &&
    /rate limit|too many requests|status:\s*429/i.test(error.message)
  );
}

// Share one budget per endpoint across app screens. No response caching: a
// second block check must observe a reorg, even within a single render.
const fastBatchRpc = "https://rpc.montramarkets.xyz";
function policyFor(url: string) {
  return url === fastBatchRpc
    ? { batchSize: 20, paceMs: 120 }
    : { batchSize: 4, paceMs: 750 };
}

const queues = new Map<string, Promise<void>>();
function reserve(url: string, paceMs: number) {
  const turn = queues.get(url) ?? Promise.resolve();
  queues.set(
    url,
    turn.then(() => wait(paceMs)),
  );
  return turn;
}

export function readTransport(url: string, batch = true) {
  const { batchSize, paceMs } = policyFor(url);
  const transport = http(url, {
    batch: batch && { batchSize, wait: 12 },
    retryCount: 0,
    timeout: 30000,
    fetchOptions: {
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    },
    async fetchFn(input, init) {
      await reserve(url, paceMs);
      return fetch(input, init);
    },
  });
  return (...args: Parameters<typeof transport>) => {
    const underlying = transport(...args);
    const request = async (
      ...[input, options]: Parameters<typeof underlying.request>
    ) => {
      if (!reads.has(input.method))
        throw Error("Only public network reads are supported.");
      for (let attempt = 0; ; attempt++) {
        try {
          return await underlying.request(
            input,
            input.method === "eth_getLogs" && !options?.signal
              ? { ...options, dedupe: true }
              : options,
          );
        } catch (error) {
          if (attempt >= 2 || !throttled(error) || options?.signal?.aborted)
            throw error;
          await wait(1000 * 2 ** attempt + Math.random() * 250);
        }
      }
    };
    return { ...underlying, request: request as typeof underlying.request };
  };
}

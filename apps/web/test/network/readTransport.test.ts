import { afterEach, expect, it, vi } from "vitest";
import { createPublicClient } from "viem";
import { readTransport } from "../../src/network/readTransport";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function node(host: string) {
  return createPublicClient({
    cacheTime: 0,
    transport: readTransport("https://" + host + ".invalid"),
  });
}
it("groups concurrent reads, preserves response ids and never sends a write", async () => {
  const fetch = vi.fn(async (_url, init) =>
    Response.json(
      JSON.parse(init.body)
        .reverse()
        .map(({ id, method }: { id: number; method: string }) => ({
          id,
          jsonrpc: "2.0",
          result: method === "eth_chainId" ? "0x1863d" : "0x11",
        })),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const rpc = node("batch");
  expect(await Promise.all([rpc.getChainId(), rpc.getBlockNumber()])).toEqual([
    99901,
    17n,
  ]);
  await expect(
    rpc.request({ method: "eth_sendRawTransaction", params: ["0x"] }),
  ).rejects.toThrow("Only public");
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("retries a limited read, then stops on a real RPC error", async () => {
  let attempts = 0;
  const fetch = vi.fn(async (_url, init) =>
    Response.json(
      JSON.parse(init.body).map(({ id }: { id: number }) => ({
        id,
        jsonrpc: "2.0",
        error: {
          code: -32005,
          message:
            ++attempts === 1 ? "Rate Limit Exceeded" : "execution reverted",
        },
      })),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(node("throttled").getBlockNumber()).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("shares identical in-flight log reads without caching the next verification", async () => {
  const fetch = vi.fn(async (_url, init) =>
    Response.json(
      JSON.parse(init.body).map(({ id }: { id: number }) => ({
        id,
        jsonrpc: "2.0",
        result: [],
      })),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const rpc = node("logs");
  const read = () => rpc.getLogs({ fromBlock: 1n, toBlock: 2n });
  await Promise.all([read(), read()]);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toHaveLength(1);
  await read();
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("batches larger concurrent read waves on the Montra Elysium endpoint", async () => {
  const fetch = vi.fn(async (_url, init) =>
    Response.json(
      JSON.parse(init.body).map(({ id }: { id: number }) => ({
        id,
        jsonrpc: "2.0",
        result: "0x1863d",
      })),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const rpc = createPublicClient({
    cacheTime: 0,
    transport: readTransport("https://rpc.montramarkets.xyz"),
  });
  const results = await Promise.all(
    Array.from({ length: 12 }, () => rpc.getChainId()),
  );
  expect(results).toEqual(Array(12).fill(99901));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("caps concurrent log reads to 5 per JSON-RPC batch on the Montra Elysium endpoint", async () => {
  const batchSizes: number[] = [];
  const fetch = vi.fn(async (_url, init) => {
    const items = JSON.parse(init.body);
    batchSizes.push(items.length);
    return Response.json(
      items.map(({ id }: { id: number }) => ({
        id,
        jsonrpc: "2.0",
        result: [],
      })),
    );
  });
  vi.stubGlobal("fetch", fetch);
  const rpc = createPublicClient({
    cacheTime: 0,
    transport: readTransport("https://rpc.montramarkets.xyz"),
  });
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      rpc.getLogs({ fromBlock: BigInt(i + 1), toBlock: BigInt(i + 1) }),
    ),
  );
  expect(batchSizes.every((size) => size <= 5)).toBe(true);
  expect(batchSizes.reduce((sum, size) => sum + size, 0)).toBe(8);
});

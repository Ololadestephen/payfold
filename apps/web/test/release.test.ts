import { it, expect, vi, afterEach } from "vitest";
import { boundedGas, feeLimits } from "../src/network/release";
afterEach(() => {
  vi.unstubAllEnvs();
});
it("includes the gas buffer and enforces both ceilings", () => {
  const limits = { price: 3n, fee: 360n };
  expect(boundedGas(100n, 3n, limits)).toEqual({
    gas: "0x78",
    gasPrice: "0x3",
  });
  expect(() => boundedGas(101n, 3n, limits)).toThrow();
  expect(() => boundedGas(1n, 4n, limits)).toThrow();
  expect(() => boundedGas(0n, 3n, limits)).toThrow();
});
it("rejects missing or malformed release fees", () => {
  vi.stubEnv("VITE_PAYFOLD_MAX_GAS_PRICE_WEI", "1");
  vi.stubEnv("VITE_PAYFOLD_MAX_FEE_WEI", "1.2");
  expect(feeLimits).toThrow();
  vi.stubEnv("VITE_PAYFOLD_MAX_FEE_WEI", "200");
  expect(feeLimits()).toEqual({ price: 1n, fee: 200n });
});
it("polls Elysium receipts for dual-RPC inclusion without replacement scans", async () => {
  vi.stubEnv("MODE", "mainnet");
  vi.resetModules();
  const { receiptWait } = await import("../src/network/release");
  expect(receiptWait(400)).toEqual({
    timeout: 120000,
    pollingInterval: 2500,
    checkReplacement: false,
  });
});

it("confirms dual-RPC inclusion before L1 finality and distinguishes finalized blocks", async () => {
  const blockHash = ("0x" + "ab".repeat(32)) as `0x${string}`;
  const finalizedHash = ("0x" + "cd".repeat(32)) as `0x${string}`;
  let finalizedNum = "0x10";
  let mismatchSecond = false;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "[]"));
    const items = Array.isArray(body) ? body : [body];
    const isSecond = String(url).includes("kinetiq");
    const out = items.map(
      ({ id, method, params }: { id: number; method: string; params: string[] }) => {
        if (method === "eth_chainId")
          return { id, jsonrpc: "2.0", result: "0x1863d" };
        if (method === "eth_getBlockByNumber") {
          const tag = params[0];
          if (tag === "latest")
            return {
              id,
              jsonrpc: "2.0",
              result: { number: "0x20", hash: blockHash },
            };
          if (tag === "finalized")
            return {
              id,
              jsonrpc: "2.0",
              result: { number: finalizedNum, hash: finalizedHash },
            };
          return {
            id,
            jsonrpc: "2.0",
            result: {
              number: "0x20",
              hash:
                mismatchSecond && isSecond
                  ? ("0x" + "ff".repeat(32))
                  : blockHash,
            },
          };
        }
        throw Error("Unexpected method: " + method);
      },
    );
    return Response.json(Array.isArray(body) ? out : out[0]);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("MODE", "mainnet");
  vi.resetModules();
  const { confirmPublicInclusion } = await import("../src/network/release");

  expect(await confirmPublicInclusion(0x20n, blockHash)).toEqual({
    finalized: false,
  });

  finalizedNum = "0x25";
  expect(await confirmPublicInclusion(0x20n, blockHash)).toEqual({
    finalized: true,
  });

  mismatchSecond = true;
  await expect(confirmPublicInclusion(0x20n, blockHash)).rejects.toThrow(
    "Waiting for both networks",
  );
  vi.unstubAllGlobals();
});

it("cross-verifies finalized head when one RPC temporarily returns finalized block not found", async () => {
  const targetHash = ("0x" + "11".repeat(32)) as `0x${string}`;
  const finHash = ("0x" + "22".repeat(32)) as `0x${string}`;
  let mismatchCanonical = false;
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "[]"));
    const items = Array.isArray(body) ? body : [body];
    const isMontra = String(url).includes("montramarkets");
    const out = items.map(
      ({ id, method, params }: { id: number; method: string; params: string[] }) => {
        if (method === "eth_chainId")
          return { id, jsonrpc: "2.0", result: "0x1863d" };
        if (method === "eth_getBlockByNumber") {
          const tag = params[0];
          if (tag === "latest")
            return {
              id,
              jsonrpc: "2.0",
              result: { number: "0x30", hash: finHash },
            };
          if (tag === "finalized") {
            if (isMontra)
              return {
                id,
                jsonrpc: "2.0",
                error: { code: -32000, message: "finalized block not found" },
              };
            return {
              id,
              jsonrpc: "2.0",
              result: { number: "0x25", hash: finHash },
            };
          }
          if (tag === "0x25")
            return {
              id,
              jsonrpc: "2.0",
              result: {
                number: "0x25",
                hash:
                  mismatchCanonical && isMontra
                    ? ("0x" + "ee".repeat(32))
                    : finHash,
              },
            };
          return {
            id,
            jsonrpc: "2.0",
            result: { number: "0x10", hash: targetHash },
          };
        }
        throw Error("Unexpected method: " + method);
      },
    );
    return Response.json(Array.isArray(body) ? out : out[0]);
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("MODE", "mainnet");
  vi.resetModules();
  const { confirmPublicBlock } = await import("../src/network/release");

  await expect(confirmPublicBlock(0x10n, targetHash)).resolves.toBeUndefined();

  mismatchCanonical = true;
  await expect(confirmPublicBlock(0x10n, targetHash)).rejects.toThrow(
    "Waiting for both networks",
  );
  vi.unstubAllGlobals();
});

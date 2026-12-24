// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeFunctionData, numberToHex } from "viem";
import { abi } from "../src/abi";
import {
  clearBrowserSession,
  connectBrowser,
  localAccount,
  reconnectBrowser,
  saveBrowserSession,
} from "../src/account";
import { config } from "./localFixture";
import { LOCAL_CHAIN_ID } from "../src/network/local";

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("wallet connection", () => {
  it("reports a missing or empty wallet", async () => {
    await expect(connectBrowser(config)).rejects.toThrow(/No browser wallet/);
    vi.stubGlobal("ethereum", { request: vi.fn().mockResolvedValue([]) });
    await expect(connectBrowser(config)).rejects.toThrow(
      /No authorized wallet/,
    );
  });

  it("requires the exact Anvil deployment before connecting", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce([config.payer])
      .mockResolvedValueOnce("0x1")
      .mockResolvedValueOnce([config.payer])
      .mockResolvedValueOnce(LOCAL_CHAIN_ID)
      .mockResolvedValueOnce({ hash: config.codeHash })
      .mockResolvedValueOnce([config.payer])
      .mockResolvedValueOnce(LOCAL_CHAIN_ID)
      .mockResolvedValueOnce({ hash: config.deploymentBlockHash });
    vi.stubGlobal("ethereum", { request });
    await expect(connectBrowser(config)).rejects.toThrow(/Wrong network/);
    expect(request).toHaveBeenCalledTimes(2);
    await expect(connectBrowser(config)).rejects.toThrow(/Wrong deployment/);
    await expect(connectBrowser(config)).resolves.toMatchObject({
      address: config.payer,
      local: false,
    });
    expect(request).toHaveBeenLastCalledWith({
      method: "eth_getBlockByNumber",
      params: ["0xa", false],
    });
  });

  it("keeps local roles distinct and accepts only the selected sender", async () => {
    const payer = localAccount(config, "payer");
    const recipient = localAccount(config, "recipient");
    expect(await payer.provider.request({ method: "eth_accounts" })).toEqual([
      config.payer,
    ]);
    expect(
      await recipient.provider.request({ method: "eth_accounts" }),
    ).toEqual([config.recipient]);
    await expect(
      payer.provider.request({
        method: "eth_sendTransaction",
        params: [{ from: config.recipient, to: config.address, data: "0x" }],
      }),
    ).rejects.toThrow(/Invalid local transaction/);

    // Rejects mismatched value on payable Payfold calls and any value on non-payable calls
    const sendData = encodeFunctionData({
      abi,
      functionName: "sendCompute",
      args: [config.recipient, 10n ** 16n, 5n * 10n ** 15n],
    });
    await expect(
      payer.provider.request({
        method: "eth_sendTransaction",
        params: [
          {
            from: config.payer,
            to: config.address,
            data: sendData,
            value: numberToHex(5n * 10n ** 15n + 1n),
          },
        ],
      }),
    ).rejects.toThrow(/Invalid local transaction/);
  });

  it("silently reconnects a previously authorized browser wallet without prompting", async () => {
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_accounts") return [config.payer];
      if (method === "eth_chainId") return numberToHex(LOCAL_CHAIN_ID);
      if (method === "eth_getBlockByNumber")
        return { hash: config.deploymentBlockHash };
      throw Error("Unexpected method: " + method);
    });
    vi.stubGlobal("ethereum", { request, on: vi.fn(), removeListener: vi.fn() });
    expect(await reconnectBrowser(config)).toBeUndefined();
    expect(request).not.toHaveBeenCalled();

    saveBrowserSession(config, config.payer);
    await expect(reconnectBrowser(config)).resolves.toMatchObject({
      address: config.payer,
      name: "Browser wallet",
      local: false,
    });
    expect(request.mock.calls.map(([c]) => c.method)).toEqual([
      "eth_accounts",
      "eth_chainId",
      "eth_getBlockByNumber",
    ]);

    clearBrowserSession(config);
    expect(await reconnectBrowser(config)).toBeUndefined();
  });
});

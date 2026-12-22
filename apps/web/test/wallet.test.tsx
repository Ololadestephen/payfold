// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { WalletPicker } from "../src/dashboard/wallet";
import { localAccount } from "../src/account";
import { LOCAL_CHAIN_ID } from "../src/network/local";
import { config } from "./localFixture";
import { installDialogShim } from "./dom";

beforeAll(installDialogShim);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("wallet picker", () => {
  it("selects or disconnects a local test account", () => {
    const onChange = vi.fn();
    const close = vi.fn();
    const { rerender } = render(
      <WalletPicker {...{ config, onChange, close }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Test recipient/ }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        address: config.recipient,
        local: true,
      }),
    );
    rerender(
      <WalletPicker
        {...{ config, onChange, close }}
        account={localAccount(config, "recipient")}
      />,
    );
    expect(
      screen.getByRole("dialog", { name: "Connected wallet" }),
    ).toBeTruthy();
    expect(screen.getByText(config.recipient)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Test payer/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Test recipient/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(onChange).toHaveBeenLastCalledWith();
  });

  it("displays a wallet connection error and keeps the account unchanged", async () => {
    const onChange = vi.fn();
    vi.stubGlobal("ethereum", {
      request: vi.fn().mockRejectedValue(new Error("Connection refused")),
    });
    render(
      <WalletPicker config={config} onChange={onChange} close={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Browser wallet/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Connection refused",
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("uses the OKX provider and waits for a separate network switch request", async () => {
    const onChange = vi.fn();
    const otherWallet = vi.fn();
    let chainId = "0x1";
    const target = `0x${LOCAL_CHAIN_ID.toString(16)}`;
    const request = vi.fn(async ({ method }: { method: string }) => {
      switch (method) {
        case "eth_requestAccounts":
          return [config.payer];
        case "eth_chainId":
          return chainId;
        case "wallet_switchEthereumChain":
          chainId = target;
          return null;
        case "eth_getBlockByNumber":
          return { hash: config.deploymentBlockHash };
        default:
          throw Error(method);
      }
    });
    const okx = { request };
    vi.stubGlobal("ethereum", { request: otherWallet });
    vi.stubGlobal("okxwallet", okx);
    render(
      <WalletPicker config={config} onChange={onChange} close={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /OKX Wallet on/ }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "OKX Wallet reported chain ID 1",
    );
    expect(request.mock.calls.map(([call]) => call.method)).toEqual([
      "eth_requestAccounts",
      "eth_chainId",
    ]);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Switch network in OKX Wallet" }),
    );
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        address: config.payer,
        local: false,
        name: "OKX Wallet",
        provider: okx,
      }),
    );
    expect(request).toHaveBeenCalledWith({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: target }],
    });
    expect(request).toHaveBeenLastCalledWith({
      method: "eth_getBlockByNumber",
      params: ["0xa", false],
    });
    expect(otherWallet).not.toHaveBeenCalled();
  });
});

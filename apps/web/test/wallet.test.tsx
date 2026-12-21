// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { WalletPicker } from "../src/dashboard/wallet";
import { localAccount } from "../src/account";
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
});

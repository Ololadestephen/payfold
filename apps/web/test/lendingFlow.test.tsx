// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as fixed from "../src/lending/fixed";
import { config } from "./localFixture";
import { Lending } from "../src/lending/Lending";
import { advanceDay } from "../src/lending/clock";
import { snapshot } from "../src/lending/read";
import type { Account } from "../src/account";
import { checkWallet, confirm } from "../src/lending/trade";
import { localAccount } from "../src/account";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
it("shows fixed-term loans on regular forks and isolates the Morpho market", async () => {
  vi.spyOn(fixed, "book").mockRejectedValue(Error("Local fork changed"));
  render(<Lending config={config} view="Earn" />);
  expect(screen.getByText(/Set a term of 1 to 90 days/)).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Morpho simulation" }),
  ).toBeNull();
  await screen.findByRole("alert");
  await expect(snapshot(config, config.payer)).rejects.toThrow(/lending fork/);
});
it("rejects clock changes from a test role outside this fork", async () => {
  const other = localAccount({ ...config, payer: config.address }, "payer");
  await expect(advanceDay(config, other)).rejects.toThrow(/test role/);
});
it("keeps malformed and uncertain submissions blocked without sending again", async () => {
  localStorage.setItem("pending", "{");
  await expect(confirm("pending", config.payer)).rejects.toThrow(/Unreadable/);
  expect(localStorage.getItem("pending")).toBe("{");
});

it("rejects a browser wallet connected to another Anvil session before any signature", async () => {
  const methods: string[] = [];
  const wallet = {
    address: config.payer,
    local: false,
    name: "Browser wallet",
    provider: {
      request: async ({ method }: { method: string }) => {
        methods.push(method);
        if (method === "eth_accounts") return [config.payer];
        if (method === "eth_getBlockByNumber") return { hash: "0x00" };
        throw Error("Unexpected request");
      },
    },
  } as unknown as Account;
  await expect(checkWallet(config, wallet)).rejects.toThrow(/fork changed/);
  expect(methods).toEqual(["eth_accounts", "eth_getBlockByNumber"]);
});

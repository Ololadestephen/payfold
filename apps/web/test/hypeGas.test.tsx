// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config } from "./localFixture";
import { installDialogShim } from "./dom";
import type { Account } from "../src/account";
import {
  assertSufficientGas,
  evaluateGas,
  estimatedTxFee,
} from "../src/network/gas";
import { HypeGasPrompt } from "../src/HypeGasPrompt";
import { ReceivedPayment } from "../src/team/directory/ReceivedPayment";

const mocks = vi.hoisted(() => ({
  getBalance: vi.fn(),
  getGasPrice: vi.fn(),
}));

vi.mock("../src/network/local", async (actual) => ({
  ...(await actual<typeof import("../src/network/local")>()),
  client: {
    getBalance: mocks.getBalance,
    getGasPrice: mocks.getGasPrice,
  },
}));

const alice = "0x0000000000000000000000000000000000000a11" as const;
const bob = "0x0000000000000000000000000000000000000b0b" as const;

beforeEach(() => {
  installDialogShim();
  vi.resetAllMocks();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("distinguishes zero, insufficient positive, ok, and unavailable HYPE balances", () => {
  expect(evaluateGas(undefined, 100n)).toEqual({ kind: "unavailable" });
  expect(evaluateGas(0n, 100n)).toEqual({
    kind: "zero",
    balance: 0n,
    required: 100n,
  });
  expect(evaluateGas(50n, 100n)).toEqual({
    kind: "insufficient",
    balance: 50n,
    required: 100n,
  });
  expect(evaluateGas(100n, 100n)).toEqual({
    kind: "ok",
    balance: 100n,
    required: 100n,
  });
  expect(estimatedTxFee(100_000n, 1_000_000_000n)).toBe(120_000_000_000_000n);

  expect(() => assertSufficientGas({ kind: "zero", balance: 0n })).toThrow(
    /need a little HYPE/,
  );
  expect(() =>
    assertSufficientGas({
      kind: "insufficient",
      balance: 10n ** 15n,
      required: 2n * 10n ** 15n,
    }),
  ).toThrow(/below the estimated/);
  expect(() => assertSufficientGas({ kind: "unavailable" })).not.toThrow();
});

it("shows ownership statement only for verified funds, opens Add HYPE modal, and resets dismissal on wallet switch", () => {
  const onRefresh = vi.fn();
  const { rerender } = render(
    <HypeGasPrompt
      address={alice}
      verifiedFunds={true}
      status={{ kind: "zero", balance: 0n }}
      onRefresh={onRefresh}
    />,
  );

  expect(screen.getByText("You need a little HYPE")).toBeTruthy();
  expect(
    screen.getByText(
      /Your Compute is in your wallet\. Add test HYPE on this network to cover fees when you send, convert, redeem or borrow\./,
    ),
  ).toBeTruthy();

  // Add HYPE opens funding instructions with copyable wallet address and no dollar promises
  fireEvent.click(screen.getByRole("button", { name: "Add HYPE" }));
  expect(screen.getByRole("dialog", { name: "Add HYPE" })).toBeTruthy();
  expect(screen.getByText(alice)).toBeTruthy();
  expect(screen.getByText(/Don’t send real funds/)).toBeTruthy();
  expect(screen.queryByText(/\$\d/)).toBeNull();

  // Check HYPE balance triggers refresh callback without auto-submitting
  fireEvent.click(screen.getByRole("button", { name: "Check HYPE balance" }));
  expect(onRefresh).toHaveBeenCalledOnce();

  // Maybe later dismisses prompt for alice
  fireEvent.click(screen.getByRole("button", { name: "Maybe later" }));
  expect(screen.queryByText("You need a little HYPE")).toBeNull();

  // Switching to bob shows prompt again; verifiedFunds=false omits ownership statement
  rerender(
    <HypeGasPrompt
      address={bob}
      verifiedFunds={false}
      status={{ kind: "zero", balance: 0n }}
      onRefresh={onRefresh}
    />,
  );
  expect(screen.getByText("You need a little HYPE")).toBeTruthy();
  expect(screen.queryByText(/Your Compute is in your wallet/)).toBeNull();

  // Insufficient positive balance state
  rerender(
    <HypeGasPrompt
      address={bob}
      verifiedFunds={true}
      status={{
        kind: "insufficient",
        balance: 500_000_000_000_000n,
        required: 1_500_000_000_000_000n,
      }}
      onRefresh={onRefresh}
    />,
  );
  expect(screen.getByText("Not enough HYPE for this transaction")).toBeTruthy();
  expect(screen.getByText(/0\.0005 HYPE/)).toBeTruthy();
  expect(screen.getByText(/0\.0015 HYPE/)).toBeTruthy();

  // Unavailable RPC state never claims 0 HYPE
  rerender(
    <HypeGasPrompt
      address={bob}
      verifiedFunds={true}
      status={{ kind: "unavailable" }}
      onRefresh={onRefresh}
    />,
  );
  expect(screen.getByText("HYPE balance unavailable")).toBeTruthy();
  expect(screen.queryByText("You need a little HYPE")).toBeNull();
});

it("shows zero-HYPE guidance on ReceivedPayment and clears after top-up refresh", async () => {
  const hash = config.deploymentBlockHash;
  const account = {
    address: config.recipient,
    team: { identityToken: async () => "token" },
  } as unknown as Account;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        id: "p1",
        email: "recipient@example.test",
        shares: "0.05",
        payer: config.payer,
        recipient: config.recipient,
        hash,
        mail: "Submitted",
        created: Date.now(),
      }),
    ),
  );
  mocks.getBalance.mockResolvedValueOnce(0n);

  render(
    <ReceivedPayment
      account={account}
      config={config}
      hash={hash}
      manage={vi.fn()}
    />,
  );

  expect(await screen.findByText("0.05 Compute received")).toBeTruthy();
  expect(await screen.findByText("You need a little HYPE")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open portfolio" })).toBeTruthy();

  // Top up HYPE and refresh via Add HYPE modal
  mocks.getBalance.mockResolvedValueOnce(10n ** 17n);
  fireEvent.click(screen.getByRole("button", { name: "Add HYPE" }));
  fireEvent.click(screen.getByRole("button", { name: "Check HYPE balance" }));

  await waitFor(() =>
    expect(screen.queryByText("You need a little HYPE")).toBeNull(),
  );
  expect(screen.getByText("0.05 Compute received")).toBeTruthy();
});

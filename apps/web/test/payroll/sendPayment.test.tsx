// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { config } from "../localFixture";
import { installDialogShim } from "../dom";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import { TransactionNotices } from "../../src/TransactionNotice";
import { SendPayment } from "../../src/payroll/SendPayment";
import {
  classifyDestination,
  resolveComputeAmount,
} from "../../src/payroll/destination";
import {
  pendingTransfer,
  reviewTransfer,
  submitTransfer,
  verifyTransfer,
  walletFunds,
} from "../../src/payroll/transfer";
import { TeamFailure, teamApi } from "../../src/team/directory/api";
import { encodeAttempt, purchaseKey } from "../../src/settlement/journal";

vi.mock("../../src/payroll/transfer", () => ({
  decimals: { Compute: 18, USDC: 6 },
  walletFunds: vi.fn(),
  pendingTransfer: vi.fn(),
  reviewTransfer: vi.fn(),
  submitTransfer: vi.fn(),
  verifyTransfer: vi.fn(),
}));

vi.mock("../../src/team/directory/api", async (actual) => ({
  ...(await actual<typeof import("../../src/team/directory/api")>()),
  teamApi: vi.fn(),
}));

const fixedConfig = { ...config, fixedTerm: true as const };
const txHash = ("0x" + "ab".repeat(32)) as `0x${string}`;

const walletAccount = {
  address: config.payer,
  provider: { request: vi.fn() },
  local: true as const,
  name: "Test payer",
};

const privyAccount = {
  ...walletAccount,
  local: false as const,
  name: "Privy wallet",
  provider: {
    request: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
  team: {
    identityToken: vi.fn(async () => "id-token"),
    signInvitation: vi.fn(async () => "0xsig"),
  },
};

beforeEach(() => {
  installDialogShim();
  vi.resetAllMocks();
  vi.mocked(walletFunds).mockResolvedValue({
    head: { number: 10n, hash: config.deploymentBlockHash },
    balance: 2_000_000_000_000_000_000n,
  } as Awaited<ReturnType<typeof walletFunds>>);
  vi.mocked(pendingTransfer).mockReturnValue(undefined);
  vi.mocked(reviewTransfer).mockResolvedValue({
    order: {
      currency: "Compute",
      from: config.payer,
      to: config.recipient,
      value: 50_000_000_000_000_000n,
    },
    step: "send",
    allowance: 0n,
    gas: 50_000n,
    gasPrice: 1_000_000_000n,
    estimatedFee: 60_000_000_000_000n,
    nativeBalance: 1_000_000_000_000_000_000n,
    nonce: 1,
    block: "10",
    anchor: config.deploymentBlockHash,
  });
  vi.mocked(submitTransfer).mockResolvedValue(txHash);
  vi.mocked(verifyTransfer).mockResolvedValue({
    order: {
      currency: "Compute",
      from: config.payer,
      to: config.recipient,
      value: 50_000_000_000_000_000n,
    },
    step: "send",
    hash: txHash,
    status: "success",
    finalized: true,
  });
});

afterEach(cleanup);

it("classifies email, wallet and invalid destinations and resolves USD estimates", () => {
  expect(classifyDestination("")).toEqual({ kind: "empty" });
  expect(classifyDestination(config.recipient)).toEqual({
    kind: "wallet",
    value: config.recipient,
  });
  expect(classifyDestination("Alice@Example.com")).toEqual({
    kind: "email",
    email: "alice@example.com",
  });
  expect(classifyDestination("not-an-address").kind).toBe("invalid");
  expect(classifyDestination("bad@email").kind).toBe("invalid");

  const price = {
    usd: 50n * 10n ** 18n,
    at: Date.now(),
    expires: Date.now() + 60_000,
    block: 100,
  };
  expect(resolveComputeAmount("25", "USD", price).text).toBe("0.5");
  expect(() => resolveComputeAmount("25", "USD", null)).toThrow(
    /USD estimate unavailable/,
  );
});

it("sends directly to a wallet without creating a team and shows estimated HYPE fee", async () => {
  const connect = vi.fn();
  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: walletAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={walletAccount}
          connect={connect}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  fireEvent.change(await screen.findByLabelText("Email or wallet address"), {
    target: { value: config.recipient },
  });
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "0.05" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Review payment/ }));

  expect(await screen.findByText("To " + config.recipient)).toBeTruthy();
  expect(screen.getByText(/Estimated sender fee/)).toBeTruthy();
  expect(screen.getAllByText(/HYPE/).length).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: "Confirm transfer" }));
  await waitFor(() => expect(submitTransfer).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(verifyTransfer).toHaveBeenCalledTimes(1));
  expect(await screen.findByText("0.05 Compute sent.")).toBeTruthy();
  expect(
    await screen.findByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  expect(await screen.findByLabelText("Email or wallet address")).toBeTruthy();
});

it("explains Privy requirement for email sends on a regular wallet while keeping wallet path", async () => {
  const connect = vi.fn();
  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: walletAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={walletAccount}
          connect={connect}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  fireEvent.change(await screen.findByLabelText("Email or wallet address"), {
    target: { value: "friend@example.com" },
  });
  expect(
    screen.getByText(/To pay by email, sign in with a browser wallet, email, or Google/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Switch sign-in" }));
  expect(connect).toHaveBeenCalledOnce();
});

it("prepares an email payment, verifies transfer and separates email rejection from confirmed payment", async () => {
  const prepared = {
    id: "pay-1",
    email: "newuser@example.com",
    shares: "0.05",
    payer: config.payer,
    recipient: config.recipient,
    hash: null,
    mail: null,
    created: Date.now(),
  };
  const request = vi.fn(async (action: string) => {
    if (action === "list")
      return {
        sent: [],
        received: [],
        payments: [],
        live: true,
        canInvite: true,
      };
    if (action === "preparePayment") return prepared;
    if (action === "confirmPayment")
      return { ...prepared, hash: txHash, mail: "Rejected" };
    throw Error("unexpected action " + action);
  });
  vi.mocked(teamApi).mockReturnValue({
    request: request as ReturnType<typeof teamApi>["request"],
    invite: vi.fn(),
  });

  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: privyAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={privyAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  await waitFor(() => expect(request).toHaveBeenCalledWith("list"));
  fireEvent.change(screen.getByLabelText("Email or wallet address"), {
    target: { value: "newuser@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "0.05" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));

  expect(await screen.findByText("Review email payment")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Review Compute transfer" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Confirm transfer" }),
  );

  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("confirmPayment", {
      id: "pay-1",
      hash: txHash,
    }),
  );
  expect(
    await screen.findByText(
      /Payment confirmed on-chain, but the email notification wasn’t delivered/,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(/Email rejected\. Share the receipt link privately/),
  ).toBeTruthy();
  expect(screen.getByText(/Don’t send again/)).toBeTruthy();
});

it("surfaces duplicate email payment protection and pending transfer recovery", async () => {
  const request = vi.fn(async (action: string) => {
    if (action === "list")
      return {
        sent: [],
        received: [],
        payments: [],
        live: true,
        canInvite: true,
      };
    if (action === "preparePayment")
      throw new TeamFailure(
        "A matching payment was prepared recently. Check Activity before preparing another.",
      );
    throw Error("unexpected");
  });
  vi.mocked(teamApi).mockReturnValue({
    request: request as ReturnType<typeof teamApi>["request"],
    invite: vi.fn(),
  });

  const { unmount } = render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: privyAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={privyAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );
  await waitFor(() => expect(request).toHaveBeenCalledWith("list"));
  fireEvent.change(screen.getByLabelText("Email or wallet address"), {
    target: { value: "dup@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "0.05" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /A matching payment was prepared recently/,
  );
  unmount();

  vi.mocked(pendingTransfer).mockReturnValue({
    block: "10",
    anchor: config.deploymentBlockHash,
    nonce: 2,
    order: {
      currency: "Compute",
      from: config.payer,
      to: config.recipient,
      value: "50000000000000000",
    },
  });
  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: walletAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={walletAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );
  expect(
    await screen.findByText(/Check the previous Compute transfer/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Review payment/ })).toBeNull();
});

it("lets visitors draft before sign-in without requesting a transfer", async () => {
  const connect = vi.fn();
  const view = render(<SendPayment config={fixedConfig} connect={connect} />);
  fireEvent.change(screen.getByLabelText("Email or wallet address"), {
    target: { value: config.recipient },
  });
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "1.2" },
  });
  fireEvent.click(screen.getByLabelText(/Include gas/));
  fireEvent.change(screen.getByLabelText("Extra HYPE for recipient"), {
    target: { value: "0.001" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Sign in to review" }));
  expect(connect).toHaveBeenCalledOnce();
  expect(walletFunds).not.toHaveBeenCalled();
  view.rerender(
    <SendPayment
      config={fixedConfig}
      connect={connect}
      account={walletAccount}
    />,
  );
  await screen.findByText("2 Compute");
  expect(screen.getByDisplayValue("1.2")).toBeTruthy();
  expect(screen.getByDisplayValue("0.001")).toBeTruthy();
  expect(reviewTransfer).not.toHaveBeenCalled();
  expect(submitTransfer).not.toHaveBeenCalled();
});

it("offers Buy Compute directly in Send and connects or opens the purchase form", async () => {
  const connect = vi.fn();
  const { unmount } = render(
    <SendPayment config={fixedConfig} connect={connect} />,
  );
  expect(screen.getByText("Need Compute?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Buy now" }));
  expect(connect).toHaveBeenCalledOnce();
  unmount();

  const browserAccount = {
    ...privyAccount,
    name: "Browser wallet",
    team: undefined,
  };
  localStorage.setItem(
    purchaseKey(fixedConfig, browserAccount.address),
    encodeAttempt({
      blockHash: fixedConfig.deploymentBlockHash,
      blockNumber: 11n,
      nonce: 2,
      value: 1000n,
      floor: 99n,
      deadline: 123n,
    }),
  );
  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: browserAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={browserAccount}
          connect={connect}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Buy now" }));
  expect(await screen.findByText("Buy Compute")).toBeTruthy();
  expect(await screen.findByLabelText("Transaction hash")).toBeTruthy();
  localStorage.clear();
});

it("lets a connected browser wallet prepare and send an email payment without prompting on mount", async () => {
  const browserAccount = {
    address: config.payer,
    name: "Browser wallet",
    local: false as const,
    provider: {
      request: vi.fn(),
      on: vi.fn(),
      removeListener: vi.fn(),
    },
  };
  const prepared = {
    id: "pay-browser-1",
    email: "friend@example.com",
    shares: "0.05",
    payer: config.payer,
    recipient: config.recipient,
    hash: null,
    mail: null,
    created: 1_700_000_000_000,
  };
  const request = vi.fn(async (action: string) => {
    if (action === "list")
      return {
        sent: [],
        received: [],
        payments: [],
        live: true,
        canInvite: false,
      };
    if (action === "preparePayment") return prepared;
    if (action === "confirmPayment")
      return { ...prepared, hash: txHash, mail: "Submitted" };
    throw Error("unexpected action " + action);
  });
  vi.mocked(teamApi).mockReturnValue({
    request: request as ReturnType<typeof teamApi>["request"],
    invite: vi.fn(),
  });

  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: browserAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={browserAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  expect(request).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText("Email or wallet address"), {
    target: { value: "friend@example.com" },
  });
  expect(
    screen.getByText(/sign one quick message with your wallet/),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "0.05" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));

  expect(await screen.findByText("Review email payment")).toBeTruthy();
  expect(request).toHaveBeenCalledWith("list");
  expect(request).toHaveBeenCalledWith("preparePayment", {
    email: "friend@example.com",
    shares: "0.05",
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Review Compute transfer" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Confirm transfer" }),
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("confirmPayment", {
      id: "pay-browser-1",
      hash: txHash,
    }),
  );
  expect(
    await screen.findByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  expect(
    screen.getByText(/Notification email sent to friend@example\.com/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Send again" }));
  expect(await screen.findByLabelText("Email or wallet address")).toBeTruthy();
});

it("shows Step 1 complete for direct Compute + HYPE gift, then Transfer successful after Step 2", async () => {
  const approveHash = ("0x" + "22".repeat(32)) as `0x${string}`;
  const order = {
    currency: "Compute" as const,
    from: config.payer,
    to: config.recipient,
    value: 50_000_000_000_000_000n,
    nativeGift: 100_000_000_000_000n,
  };
  vi.mocked(reviewTransfer)
    .mockResolvedValueOnce({
      order,
      step: "approve",
      allowance: 0n,
      gas: 46_000n,
      gasPrice: 1_000_000_000n,
      estimatedFee: 46_000_000_000_000n,
      nativeBalance: 1_000_000_000_000_000_000n,
      nonce: 1,
      block: "10",
      anchor: config.deploymentBlockHash,
    })
    .mockResolvedValueOnce({
      order,
      step: "send",
      allowance: order.value,
      gas: 80_000n,
      gasPrice: 1_000_000_000n,
      estimatedFee: 80_000_000_000_000n,
      nativeBalance: 1_000_000_000_000_000_000n,
      nonce: 2,
      block: "11",
      anchor: config.deploymentBlockHash,
    });
  vi.mocked(submitTransfer)
    .mockResolvedValueOnce(approveHash)
    .mockResolvedValueOnce(txHash);
  vi.mocked(verifyTransfer)
    .mockResolvedValueOnce({
      order,
      step: "approve",
      hash: approveHash,
      status: "success",
      finalized: false,
    })
    .mockResolvedValueOnce({
      order,
      step: "send",
      hash: txHash,
      status: "success",
      finalized: true,
    });

  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: walletAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={walletAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  fireEvent.change(await screen.findByLabelText("Email or wallet address"), {
    target: { value: config.recipient },
  });
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "0.05" },
  });
  fireEvent.click(screen.getByLabelText(/Include gas/));
  fireEvent.change(screen.getByLabelText("Extra HYPE for recipient"), {
    target: { value: "0.0001" },
  });

  fireEvent.click(screen.getByRole("button", { name: /Review payment/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Approve 0.05 Compute" }),
  );
  const toast = await screen.findByText(/Compute approval included on Elysium/);
  expect(toast.closest(".txNotice")).toBeTruthy();
  expect(document.querySelector(".transferStepDone")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /Review payment/ }));
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Confirm transfer & HYPE gift",
    }),
  );
  expect(
    await screen.findByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  expect(screen.getByText("0.05 Compute + 0.0001 HYPE")).toBeTruthy();
});

it("still shows Transfer successful when email confirmation awaits finality and retries without paying again", async () => {
  const prepared = {
    id: "pay-finality-1",
    email: "waiting@example.com",
    shares: "0.05",
    payer: config.payer,
    recipient: config.recipient,
    hash: null,
    mail: null,
    created: 1_700_000_000_000,
  };
  vi.mocked(verifyTransfer).mockResolvedValue({
    order: {
      currency: "Compute",
      from: config.payer,
      to: config.recipient,
      value: 50_000_000_000_000_000n,
    },
    step: "send",
    hash: txHash,
    status: "success",
    finalized: false,
  });
  let confirmAttempts = 0;
  const request = vi.fn(async (action: string) => {
    if (action === "list")
      return {
        sent: [],
        received: [],
        payments: [],
        live: true,
        canInvite: true,
      };
    if (action === "preparePayment") return prepared;
    if (action === "confirmPayment") {
      confirmAttempts += 1;
      if (confirmAttempts === 1) {
        throw new TeamFailure(
          "Your transfer is included on Elysium and waiting for finality before sending the email.",
        );
      }
      return { ...prepared, hash: txHash, mail: "Submitted" };
    }
    throw Error("unexpected action " + action);
  });
  vi.mocked(teamApi).mockReturnValue({
    request: request as ReturnType<typeof teamApi>["request"],
    invite: vi.fn(),
  });

  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: privyAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={privyAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  await waitFor(() => expect(request).toHaveBeenCalledWith("list"));
  fireEvent.change(screen.getByLabelText("Email or wallet address"), {
    target: { value: "waiting@example.com" },
  });
  fireEvent.change(screen.getByLabelText("Amount (Compute)"), {
    target: { value: "0.05" },
  });
  fireEvent.click(screen.getByRole("button", { name: /Continue with email/ }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Review Compute transfer" }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Confirm transfer" }),
  );

  expect(
    await screen.findByRole("heading", { name: "Transfer successful" }),
  ).toBeTruthy();
  expect(
    screen.getByText("Included on Elysium (awaiting finality)."),
  ).toBeTruthy();
  const retryButton = screen.getByRole("button", {
    name: "Check & send notification email",
  });
  fireEvent.click(retryButton);

  expect(
    await screen.findByText(/Notification email sent to waiting@example\.com/),
  ).toBeTruthy();
  expect(submitTransfer).toHaveBeenCalledTimes(1);
  expect(confirmAttempts).toBe(2);
});

it("tucks recent email payments in a collapsible drawer with sign-in status and resend button", async () => {
  const paidRow = {
    id: "pay-history-1",
    email: "alice@example.com",
    shares: "0.023096545280900705",
    nativeGift: "0.001",
    payer: config.payer,
    recipient: config.recipient,
    hash: txHash,
    mail: "Submitted",
    created: 1_700_000_000_000,
  };
  const seenRow = {
    ...paidRow,
    id: "pay-history-2",
    email: "bob@example.com",
    shares: "0.05",
    nativeGift: undefined,
    recipientSeenAt: 1_700_000_120_000,
  };
  const request = vi.fn(async (action: string) => {
    if (action === "list")
      return {
        sent: [],
        received: [],
        payments: [paidRow, seenRow],
        live: true,
        canInvite: true,
      };
    if (action === "resendPayment")
      return { ...paidRow, resendCount: 1, mail: "Submitted" };
    throw Error("unexpected action " + action);
  });
  vi.mocked(teamApi).mockReturnValue({
    request: request as ReturnType<typeof teamApi>["request"],
    invite: vi.fn(),
  });

  render(
    <TransactionNotices>
      <WalletContext.Provider
        value={{ account: privyAccount, setAccount: vi.fn() }}
      >
        <SendPayment
          config={fixedConfig}
          account={privyAccount}
          connect={vi.fn()}
        />
      </WalletContext.Provider>
    </TransactionNotices>,
  );

  const summary = await screen.findByText("Recent email payments (2)");
  const drawer = summary.closest("details")!;
  expect(drawer.open).toBe(false);
  expect(screen.queryByLabelText("Recipient receipt link")).toBeNull();
  expect(screen.getByText("0.023096 Compute + 0.001 HYPE")).toBeTruthy();
  expect(screen.getByText("Not signed in yet")).toBeTruthy();
  expect(screen.getByText("Recipient signed in")).toBeTruthy();

  fireEvent.click(
    screen.getAllByRole("button", { name: "Send notification again" })[0],
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("resendPayment", {
      id: "pay-history-1",
    }),
  );
  expect(
    await screen.findByText("Notification sent to alice@example.com."),
  ).toBeTruthy();
});

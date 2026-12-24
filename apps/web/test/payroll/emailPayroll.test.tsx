// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { config } from "../localFixture";
import type { Account } from "../../src/account";
import { EmailPayroll } from "../../src/team/directory/EmailPayroll";
import { ReceivedPayment } from "../../src/team/directory/ReceivedPayment";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import * as transfers from "../../src/payroll/transfer";
import { parseEther } from "viem";
import { installDialogShim } from "../dom";
installDialogShim();
const hash = config.deploymentBlockHash;
const account = {
  address: config.payer,
  team: { identityToken: async () => "fixture" },
} as unknown as Account;
const draft = {
  id: "test",
  email: "worker@example.test",
  shares: "0.01",
  recipient: config.recipient,
  payer: account.address,
  created: 1,
  hash: null,
  mail: null,
};
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("requires only one wallet transfer and records its hash automatically", async () => {
  const order = {
    currency: "Compute" as const,
    from: account.address,
    to: config.recipient,
    value: parseEther(draft.shares),
  };
  vi.spyOn(transfers, "walletFunds").mockResolvedValue({
    balance: order.value,
  } as Awaited<ReturnType<typeof transfers.walletFunds>>);
  vi.spyOn(transfers, "reviewTransfer").mockResolvedValue({ order } as Awaited<
    ReturnType<typeof transfers.reviewTransfer>
  >);
  const submit = vi.spyOn(transfers, "submitTransfer").mockResolvedValue(hash);
  vi.spyOn(transfers, "verifyTransfer").mockResolvedValue({
    order,
    step: "send",
    hash,
    status: "success",
    finalized: true,
  });
  const paid = { ...draft, hash, mail: "Submitted" };
  const actions: string[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    actions.push(body.action);
    if (body.action === "preparePayment") return Response.json(draft);
    expect(body).toMatchObject({ id: draft.id, hash });
    return Response.json(paid);
  });
  const update = vi.fn();
  render(
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <EmailPayroll
        config={config}
        account={account}
        list={{ live: true, canInvite: true, sent: [], received: [] }}
        payments={[]}
        update={update}
      />
    </WalletContext.Provider>,
  );
  fireEvent.change(screen.getByLabelText("Recipient email"), {
    target: { value: draft.email },
  });
  fireEvent.change(screen.getByLabelText("Compute amount"), {
    target: { value: draft.shares },
  });
  fireEvent.click(screen.getByText("Find or create wallet"));
  fireEvent.click(await screen.findByText("Review Compute transfer"));
  fireEvent.click(await screen.findByText("Confirm transfer"));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith([paid]));
  expect(actions).toEqual(["preparePayment", "confirmPayment"]);
  expect(submit).toHaveBeenCalledTimes(1);
});
it("persists the reviewed HYPE gift before signing and recovers the receipt without paying again", async () => {
  const giftWei = parseEther("0.005");
  const order = {
    currency: "Compute" as const,
    from: account.address,
    to: config.recipient,
    value: parseEther(draft.shares),
    nativeGift: giftWei,
  };
  vi.spyOn(transfers, "walletFunds").mockResolvedValue({
    balance: order.value,
    recipientBalance: 0n,
    gasPrice: 1_000_000_000n,
  } as Awaited<ReturnType<typeof transfers.walletFunds>>);
  vi.spyOn(transfers, "reviewTransfer").mockResolvedValue({
    order,
    step: "send",
    gas: 90_000n,
  } as Awaited<ReturnType<typeof transfers.reviewTransfer>>);
  // Simulate the browser closing after signing before confirmPayment can run.
  const submit = vi
    .spyOn(transfers, "submitTransfer")
    .mockImplementation(async () => {
      throw Error("Browser closed before confirmation");
    });
  const confirmCalls: Record<string, unknown>[] = [];
  const paid = { ...draft, hash, nativeGift: "0.005", mail: "Submitted" };
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.action === "preparePayment") return Response.json(draft);
    if (body.action === "confirmPayment") {
      confirmCalls.push(body);
      return Response.json(paid);
    }
    throw Error("Unexpected action: " + body.action);
  });

  const update = vi.fn();
  const firstMount = render(
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <EmailPayroll
        config={config}
        account={account}
        list={{ live: true, canInvite: true, sent: [], received: [] }}
        payments={[]}
        update={update}
      />
    </WalletContext.Provider>,
  );

  fireEvent.change(screen.getByLabelText("Recipient email"), {
    target: { value: draft.email },
  });
  fireEvent.change(screen.getByLabelText("Compute amount"), {
    target: { value: draft.shares },
  });
  fireEvent.click(screen.getByText("Find or create wallet"));
  fireEvent.click(await screen.findByLabelText(/Include gas for recipient/i));
  fireEvent.change(screen.getByLabelText(/Extra HYPE for recipient/i), {
    target: { value: "0.005" },
  });
  fireEvent.click(screen.getByText("Review Compute transfer"));
  fireEvent.click(await screen.findByText("Confirm transfer & HYPE gift"));
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
  firstMount.unmount();

  // Reopen in a new session with the prepared payment and recover using only the tx hash.
  const updateAfterRecovery = vi.fn();
  render(
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <EmailPayroll
        config={config}
        account={account}
        list={{ live: true, canInvite: true, sent: [], received: [] }}
        payments={[draft]}
        update={updateAfterRecovery}
      />
    </WalletContext.Provider>,
  );

  fireEvent.change(screen.getByLabelText("Original transaction hash"), {
    target: { value: hash },
  });
  fireEvent.click(
    screen.getByText("Verify and record payment and notify recipient"),
  );

  await waitFor(() =>
    expect(updateAfterRecovery).toHaveBeenLastCalledWith([paid]),
  );
  expect(submit).toHaveBeenCalledTimes(1);
  expect(confirmCalls).toEqual([
    expect.objectContaining({
      action: "confirmPayment",
      id: draft.id,
      hash,
      nativeGift: "0.005",
    }),
  ]);
});

it("does not display a receipt for a different wallet", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ ...draft, hash }));
  render(
    <ReceivedPayment
      account={account}
      hash={hash}
      config={config}
      manage={vi.fn()}
    />,
  );
  expect(await screen.findByText(/couldn’t open this payment/)).toBeTruthy();
  expect(screen.queryByText("Open portfolio")).toBeNull();
});

it("checks draft totals and duplicate addresses locally, then fills just the selected recipient", () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  render(
    <EmailPayroll
      config={config}
      account={account}
      list={{ live: true, canInvite: true, sent: [], received: [] }}
      payments={[draft]}
      update={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("Prepare multiple payments"));
  const paste = (value: string) =>
    fireEvent.change(screen.getByLabelText("Recipient list"), {
      target: { value },
    });
  fireEvent.change(screen.getByLabelText("Compute per person"), {
    target: { value: "0.01" },
  });
  paste(draft.email + ";" + draft.email.toUpperCase());
  expect(screen.getByRole("alert").textContent).toContain("duplicate");
  paste("invalid");
  expect(screen.getByRole("alert").textContent).toContain("Check each");
  paste(draft.email + "\nsecond@example.test");
  expect(screen.getByText("0.02 Compute total")).toBeTruthy();
  expect(screen.getByText(/Matching payment/)).toBeTruthy();
  fireEvent.click(screen.getByText("second@example.test"));
  expect(screen.getByLabelText<HTMLInputElement>("Recipient email").value).toBe(
    "second@example.test",
  );
  expect(screen.getByLabelText<HTMLInputElement>("Compute amount").value).toBe(
    "0.01",
  );
  expect(request).not.toHaveBeenCalled();
});

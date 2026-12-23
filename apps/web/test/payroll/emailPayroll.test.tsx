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

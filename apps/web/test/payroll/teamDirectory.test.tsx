// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { config, openInvoice } from "../localFixture";
import { Member } from "../../src/team/directory/Member";
import { TeamDirectory } from "../../src/team/directory/TeamDirectory";
import { WalletContext } from "../../src/contributor/portfolio/WalletContext";
import {
  captureInvite,
  dismissInvite,
  pendingInvite,
} from "../../src/team/directory/link";
import { matchesProposal } from "../../src/team/directory/payments";
import { teamApi, type Invitation } from "../../src/team/directory/api";
import { invoiceDefaults } from "../../src/contributor/proposal";
import type { Account } from "../../src/account";
const row: Invitation = {
  id: "1",
  name: "Ada",
  email: "ada@example.test",
  shares: "0.01",
  payer: config.payer,
  recipient: config.recipient,
  reference: config.deploymentBlockHash,
  expires: Date.parse("2030-01-01T00:00:00Z"),
  mail: "Preview",
  state: "Accepted",
};
const list = { sent: [], received: [], live: false, canInvite: true };
const key = "a".repeat(64);
function challenge(live = false, shares = "0.01") {
  return {
    nonce: "n",
    message: [
      "Payfold team invitation",
      location.origin,
      "Treasury: " + config.recipient,
      "Propose " + shares + " Compute to one contributor.",
      live ? "Send one invitation email." : "Create a local preview only.",
      "This message does not approve a token transfer or payment.",
      "Deployment: " + config.deploymentBlockHash,
      "Expires: 2030-01-01T00:00:00Z",
      "Request: n",
    ].join("\n"),
  };
}
function setup(results: Record<string, unknown>) {
  const calls: string[] = [];
  const account = {
    address: config.recipient,
    team: {
      identityToken: async () => "test",
      signInvitation: vi.fn(async () => "signed"),
    },
  } as unknown as Account;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      expect(url).toBe("/api/team");
      expect(init.headers.Authorization).toBe("Bearer test");
      const { action } = JSON.parse(init.body);
      calls.push(action);
      return Response.json(results[action]);
    }),
  );
  render(
    <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
      <TeamDirectory config={config} />
    </WalletContext.Provider>,
  );
  return { calls, account };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  dismissInvite();
  history.replaceState(null, "", "/");
});
it("scrubs the link, reviews without consuming, and passes only public terms to the editor", async () => {
  history.replaceState(null, "", "/#/join/" + key);
  captureInvite();
  expect(location.hash).toBe("#/team");
  const { calls } = setup({ list, review: row, accept: row });
  const button = await screen.findByText("Accept and draft invoice");
  expect(calls).toEqual(["list", "review"]);
  fireEvent.click(button);
  await waitFor(() => expect(location.hash).toBe("#/create"));
  expect(pendingInvite()).toBeUndefined();
  expect(invoiceDefaults(config.deploymentBlockHash)).toEqual({
    shares: row.shares,
    recipient: row.recipient,
    reference: row.reference,
    payer: row.payer,
  });
  expect(JSON.stringify(history.state)).not.toContain(row.email);
  expect(calls.filter((action) => action !== "list")).toEqual([
    "review",
    "accept",
  ]);
});
it("signs only after the treasury submits and shows the one-time preview", async () => {
  const { calls } = setup({
    list,
    challenge: challenge(),
    issue: { mail: "Preview", link: location.origin + "/#/join/" + key },
  });
  fireEvent.click(screen.getByText("Employees & invitations"));
  const button = await screen.findByText("Sign and create preview");
  for (const [label, value] of Object.entries({
    "Work email": row.email,
    "Employee name": row.name,
    "Proposed Compute": row.shares,
  }))
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  expect(calls).toEqual(["list"]);
  fireEvent.click(button);
  expect(await screen.findByLabelText("Private invitation link")).toBeTruthy();
  expect(calls).toEqual(["list", "challenge", "issue", "list"]);
});
it("never signs an unexpected switch to real mail", async () => {
  const { account } = setup({
    challenge: challenge(true),
  });
  await expect(
    teamApi(account, config.deploymentBlockHash).invite({}, false),
  ).rejects.toThrow("Delivery settings changed");
  expect(account.team?.signInvitation).not.toHaveBeenCalled();
});
it("withholds payment attribution on changed terms, wallet or replacement", () => {
  const invoice = openInvoice(config.address);
  invoice.terms.shares = 10n ** 16n;
  invoice.terms.expiresAt = 605800n;
  expect(matchesProposal(row, invoice, 1001n)).toBe(true);
  expect(matchesProposal(row, invoice, 1500n)).toBe(false);
  expect(matchesProposal(row, { ...invoice, predecessor: 1n }, 1000n)).toBe(
    false,
  );
  for (const changes of [
    { recipient: config.address },
    { payer: config.address },
    { reference: config.codeHash },
    { shares: "1" },
  ])
    expect(matchesProposal({ ...row, ...changes }, invoice, 1000n)).toBe(false);
});
it("lets a treasury revoke a pending invitation and hides management for members", () => {
  const manage = vi.fn();
  const pending = { ...row, state: "Pending" as const };
  const { rerender } = render(
    <Member config={config} row={pending} manage={manage} />,
  );
  fireEvent.click(screen.getByText("Revoke invitation"));
  expect(manage).toHaveBeenCalledWith("revoke");
  rerender(<Member config={config} row={pending} />);
  expect(screen.queryByText("Revoke invitation")).toBeNull();
});

it("stops a mismatched Compute proposal before opening the wallet", async () => {
  const { account } = setup({ challenge: challenge(false, "5") });
  await expect(
    teamApi(account, config.deploymentBlockHash).invite(
      { shares: "0.01" },
      false,
    ),
  ).rejects.toThrow(/draft/);
  expect(account.team?.signInvitation).not.toHaveBeenCalled();
});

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
import { resumeGoogleRoute } from "../../src/auth/access";
import { Member } from "../../src/team/directory/Member";
import { TeamInvitation } from "../../src/team/directory/TeamInvitation";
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
function setup(results: Record<string, unknown>, withPayroll = false) {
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
      const value = results[action];
      if (value instanceof Error) throw value;
      if (value instanceof Response) return value;
      return Response.json(value);
    }),
  );
  const token = pendingInvite();
  render(
    token ? (
      <TeamInvitation
        token={token}
        config={config}
        account={account}
        manage={vi.fn()}
        disabled={false}
      />
    ) : (
      <WalletContext.Provider value={{ account, setAccount: vi.fn() }}>
        <TeamDirectory
          config={
            withPayroll ? { ...config, lendingOracle: config.address } : config
          }
        />
      </WalletContext.Provider>
    ),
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
  expect(calls).toEqual(["review"]);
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
const pending = { ...row, id: "n", state: "Pending", mail: "Submitted" };
async function submit(live: boolean) {
  fireEvent.click(screen.getByText("Invitations"));
  const button = await screen.findByText(
    live ? "Sign and send invitation" : "Sign and create preview",
  );
  for (const [label, value] of Object.entries({
    "Work email": row.email,
    "Employee name": row.name,
    "Proposed Compute": row.shares,
  }))
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(button);
}
it("shows the one-time preview without a second list request", async () => {
  const { calls } = setup({
    list,
    challenge: challenge(),
    issue: {
      mail: "Preview",
      invitation: { ...pending, mail: "Preview" },
      link: location.origin + "/#/join/" + key,
    },
  });
  await submit(false);
  expect(await screen.findByLabelText("Private invitation link")).toBeTruthy();
  expect(calls).toEqual(["list", "challenge", "issue"]);
});
it("shows a saved invite immediately even if another list request would fail", async () => {
  const results = {
    list: { ...list, live: true },
    challenge: challenge(true),
    issue: { mail: "Submitted", invitation: pending },
  };
  const { calls } = setup(results);
  await submit(true);
  Object.assign(results, { list: new Error("unavailable") });
  expect(await screen.findByText(row.email)).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("status").textContent).toMatch(/sent/i);
  expect(calls).toEqual(["list", "challenge", "issue"]);
});
it.each([true, false])(
  "checks a lost response once and only trusts the signed request ID (match %s)",
  async (match) => {
    const results = {
      list: { ...list, live: true },
      challenge: challenge(true),
      issue: new Error("lost response"),
    };
    const { calls } = setup(results);
    await submit(true);
    Object.assign(results.list, {
      sent: [{ ...pending, id: match ? "n" : "different" }],
    });
    if (match) {
      expect(await screen.findByText(row.email)).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    } else {
      expect(await screen.findByRole("alert")).toBeTruthy();
      expect(screen.queryByRole("status")).toBeNull();
    }
    expect(calls).toEqual(["list", "challenge", "issue", "list"]);
  },
);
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
it("offers direct email and Google login and preserves a private invite through the Google callback", async () => {
  history.replaceState(null, "", "/#/join/" + key);
  captureInvite();
  const signIn = vi.fn();
  const methods = vi.fn(async () =>
    Response.json({ email_auth: true, google_oauth: true }),
  );
  vi.stubGlobal("fetch", methods);
  render(
    <TeamInvitation
      token={key}
      config={config}
      signIn={signIn}
      manage={vi.fn()}
      disabled={false}
    />,
  );
  fireEvent.click(await screen.findByText("Continue with email"));
  fireEvent.click(screen.getByText("Continue with Google"));
  expect(signIn.mock.calls).toEqual([["email"], ["google"]]);
  expect(methods).toHaveBeenCalledOnce();
  expect(screen.queryByText(/Accept and draft/)).toBeNull();
  history.replaceState(
    null,
    "",
    "/?privy_oauth_state=sample&privy_oauth_provider=google",
  );
  resumeGoogleRoute("test");
  expect(location.hash).toBe("#/team");
  expect(location.href).not.toContain(key);
  expect(pendingInvite()).toBe(key);
  fireEvent.click(screen.getByText("Close invitation"));
  expect(pendingInvite()).toBeUndefined();
});
it("clears an explicitly declined invite without drafting an invoice", async () => {
  history.replaceState(null, "", "/#/join/" + key);
  captureInvite();
  const { calls } = setup({ review: row, decline: {} });
  fireEvent.click(await screen.findByText("Decline"));
  await waitFor(() => expect(pendingInvite()).toBeUndefined());
  expect(calls).toEqual(["review", "decline"]);
  expect(location.hash).toBe("#/team");
});

it("shows a stale session explanation without offering acceptance", async () => {
  history.replaceState(null, "", "/#/join/" + key);
  captureInvite();
  const error =
    "This invitation belongs to an earlier test session. Ask the treasury to send a new invitation.";
  const { calls } = setup({
    review: Response.json({ error }, { status: 409 }),
  });
  expect((await screen.findByRole("alert")).textContent).toBe(error);
  expect(screen.queryByText("Accept and draft invoice")).toBeNull();
  expect(calls).toEqual(["review"]);
});
it("confirms the email recipient wallet without creating an invoice", async () => {
  history.replaceState(null, "", "/#/join/" + key);
  captureInvite();
  const direct = { ...row, purpose: "direct", reference: undefined };
  const { calls } = setup({ review: direct, accept: direct });
  fireEvent.click(await screen.findByText("Confirm receiving wallet"));
  await waitFor(() =>
    expect(location.hash).toBe("#/portfolio/" + config.recipient),
  );
  expect(history.state).toBeNull();
  expect(pendingInvite()).toBeUndefined();
  expect(calls).toEqual(["review", "accept"]);
});
it("opens the selected team action and lets the sender close it", async () => {
  setup({ list }, true);
  const email = screen.getByRole("button", { name: "Pay by email" });
  const invite = screen.getByRole("button", {
    name: "Invitations",
  });
  fireEvent.click(email);
  await screen.findByLabelText("Recipient email");
  expect(email.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(invite);
  expect(screen.queryByRole("button", { name: "Pay by email" })).toBeNull();
  expect(invite.getAttribute("aria-pressed")).toBe("true");
  expect(await screen.findByLabelText("Employee name")).toBeTruthy();
  fireEvent.click(screen.getByText("Payroll"));
  expect(email.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(email);
  expect(email.getAttribute("aria-expanded")).toBe("false");
});

it.each([true, false])(
  "creates a private wallet request with mail access %s",
  async (live) => {
    const proof = challenge();
    proof.message = proof.message.replace(
      "Propose 0.01 Compute to one contributor.",
      "Request a wallet for 0.01 Compute.",
    );
    const { calls } = setup(
      {
        list: { ...list, live, testSender: live },
        challenge: proof,
        issue: {
          invitation: { ...pending, purpose: "direct", mail: "Preview" },
          mail: "Preview",
          link: location.origin + "/#/join/" + key,
        },
      },
      true,
    );
    fireEvent.click(screen.getByText("Pay by email"));
    if (live)
      fireEvent.change(await screen.findByLabelText("Delivery"), {
        target: { value: "link" },
      });
    else {
      await screen.findByLabelText("Recipient email");
      expect(screen.queryByLabelText("Delivery")).toBeNull();
    }
    expect(screen.queryByLabelText("Employee name")).toBeNull();
    fireEvent.change(screen.getByLabelText("Recipient email"), {
      target: { value: row.email },
    });
    fireEvent.change(screen.getByLabelText("Proposed Compute"), {
      target: { value: row.shares },
    });
    fireEvent.click(screen.getByText("Sign and create link"));
    expect(
      await screen.findByLabelText("Private invitation link"),
    ).toBeTruthy();
    expect(calls).toEqual(["list", "challenge", "issue"]);
  },
);

it("opens a paid link with no acceptance or extra signature", async () => {
  const hash = "0x" + key;
  history.replaceState(null, "", "/#/paid/" + hash);
  captureInvite();
  expect(location.hash).toBe("#/team");
  const { calls } = setup({ paymentReceipt: { ...row, hash } });
  expect((await screen.findByText("Open portfolio")).getAttribute("href")).toBe(
    "#/portfolio/" + config.recipient,
  );
  expect(screen.queryByText("Decline")).toBeNull();
  expect(calls).toEqual(["paymentReceipt"]);
});
it("locks prepared email terms and keeps a failed notification separate from payment", async () => {
  const payment = {
    ...row,
    payer: config.recipient,
    recipient: config.payer,
    hash: null,
    created: Date.now(),
  };
  const hash = "0x" + key;
  const { calls, account } = setup(
    {
      list: { ...list, payments: [], live: true },
      preparePayment: payment,
      confirmPayment: { ...payment, hash, mail: "Rejected" },
    },
    true,
  );
  fireEvent.click(screen.getByText("Pay by email"));
  fireEvent.change(await screen.findByLabelText("Recipient email"), {
    target: { value: row.email },
  });
  fireEvent.change(screen.getByLabelText("Compute amount"), {
    target: { value: row.shares },
  });
  fireEvent.click(screen.getByText("Find or create wallet"));
  const address =
    await screen.findByLabelText<HTMLInputElement>("Receiving wallet");
  expect(address.readOnly).toBe(true);
  expect(address.value).toBe(config.payer);
  expect(
    screen.getByLabelText<HTMLInputElement>("Compute amount").readOnly,
  ).toBe(true);
  fireEvent.click(screen.getByText("Back to recipient"));
  fireEvent.change(screen.getByLabelText("Original transaction hash"), {
    target: { value: hash },
  });
  fireEvent.click(screen.getByText(/Verify and record/));
  expect(await screen.findByText(/Paid · Email rejected/)).toBeTruthy();
  expect(account.team?.signInvitation).not.toHaveBeenCalled();
  expect(calls).toEqual(["list", "preparePayment", "confirmPayment"]);
});
const workspace = {
  id: "alpha",
  name: "Alpha",
  role: "Owner",
  treasury: config.recipient,
  members: [
    {
      id: "owner",
      wallet: config.recipient,
      email: "owner@team.test",
      role: "Owner",
    },
  ],
  pending: [],
};
it("creates and switches local teams without leaking one-time links", async () => {
  const teams = [workspace, { ...workspace, id: "beta", name: "Beta" }];
  const link = location.origin + "/#/join/team-" + key;
  const { calls } = setup({
    workspaceList: { teams: [] },
    workspaceCreate: { teams, id: "alpha" },
    workspaceInvite: { link, teams, id: "alpha" },
  });
  fireEvent.click(screen.getByText("Members"));
  const button = await screen.findByText("Create team");
  await waitFor(() => expect(button.matches(":disabled")).toBe(false));
  fireEvent.change(screen.getByLabelText("Team name"), {
    target: { value: "Alpha" },
  });
  fireEvent.click(button);
  const invite = await screen.findByLabelText("Member email");
  fireEvent.change(invite, { target: { value: "member@team.test" } });
  fireEvent.click(screen.getByText("Create private link"));
  expect(await screen.findByDisplayValue(link)).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "beta" } });
  expect(screen.queryByDisplayValue(link)).toBeNull();
  expect(calls).toEqual([
    "workspaceList",
    "workspaceCreate",
    "workspaceInvite",
  ]);
});
it("keeps treasury actions and member data out of a member session", async () => {
  setup({
    workspaceList: {
      teams: [
        {
          ...workspace,
          role: "Member",
          members: [{ ...workspace.members[0], role: "Member" }],
        },
      ],
    },
  });
  fireEvent.click(screen.getByText("Members"));
  expect(await screen.findByText("Leave team")).toBeTruthy();
  expect(screen.queryByText("Invite a member")).toBeNull();
  expect(screen.queryByText("Rename team")).toBeNull();
  expect(screen.queryByText("Make admin")).toBeNull();
});
it("joins a workspace through a scrubbed private link without creating an invoice", async () => {
  history.replaceState(null, "", "/#/join/team-" + key);
  captureInvite();
  expect(location.hash).toBe("#/team");
  const { calls } = setup({
    workspaceReview: {
      ...workspace,
      email: "worker@team.test",
      expires: row.expires,
    },
    workspaceAccept: { teams: [workspace] },
  });
  fireEvent.click(await screen.findByText("Join team"));
  fireEvent.click(await screen.findByText("Go to Team"));
  expect(pendingInvite()).toBeUndefined();
  expect(location.hash).toBe("#/team");
  expect(calls).toEqual(["workspaceReview", "workspaceAccept"]);
});

it("lets a connected browser wallet pay by email in Team without prompting until requested", async () => {
  const calls: string[] = [];
  const browserAccount = {
    address: config.recipient,
    name: "Browser wallet",
    local: false as const,
    provider: {
      request: vi.fn(async ({ method }: { method: string }) => {
        if (method === "personal_sign") return "0x" + "11".repeat(65);
        throw Error("unexpected " + method);
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
    },
  } as unknown as Account;
  const challengeMessage = [
    "Payfold wallet session",
    location.origin,
    "Wallet: " + config.recipient,
    "Sign in to prepare and track email payments.",
    "This message does not approve a token transfer or payment.",
    "Deployment: " + config.deploymentBlockHash,
    "Expires: 2027-01-01T00:00:00.000Z",
    "Request: nonce-1",
  ].join("\n");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      calls.push(body.action);
      if (body.action === "walletChallenge")
        return Response.json({ nonce: "nonce-1", message: challengeMessage });
      if (body.action === "walletVerify")
        return Response.json({
          token: "pfw1.fixture",
          expires: Date.now() + 3_600_000,
        });
      if (body.action === "list")
        return Response.json({
          sent: [],
          received: [],
          payments: [],
          live: true,
          canInvite: false,
        });
      throw Error("unexpected " + body.action);
    }),
  );

  render(
    <WalletContext.Provider
      value={{ account: browserAccount, setAccount: vi.fn() }}
    >
      <TeamDirectory config={{ ...config, fixedTerm: true }} />
    </WalletContext.Provider>,
  );

  fireEvent.click(screen.getByText("Pay by email"));
  expect(calls).toEqual([]);
  fireEvent.click(
    await screen.findByRole("button", { name: "Continue with wallet" }),
  );
  expect(await screen.findByLabelText("Recipient email")).toBeTruthy();
  expect(calls).toEqual(["walletChallenge", "walletVerify", "list"]);
  sessionStorage.clear();
});

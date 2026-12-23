// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { JoinTeam } from "../../src/team/directory/JoinTeam";
import { Workspaces } from "../../src/team/directory/Workspaces";
import type { Account } from "../../src/account";
import type { Workspace } from "../../src/team/directory/api";
import { config } from "../localFixture";

const token = "team-" + "a".repeat(64);
function account(address: Account["address"]) {
  return {
    address,
    team: { identityToken: async () => address },
  } as unknown as Account;
}
const owner = account(config.payer);
const admin = account(config.recipient);
const workspace: Workspace = {
  id: "project",
  name: "Project",
  treasury: owner.address,
  role: "Admin",
  members: [
    {
      id: "owner",
      wallet: owner.address,
      email: "owner@example.test",
      role: "Owner",
    },
    {
      id: "admin",
      wallet: admin.address,
      email: "admin@example.test",
      role: "Admin",
    },
    {
      id: "worker",
      wallet: config.address,
      email: "worker@example.test",
      role: "Member",
    },
  ],
  pending: [],
};
const review = {
  name: workspace.name,
  treasury: owner.address,
  email: "admin@example.test",
  expires: Date.now() + 24 * 60 * 60 * 1000,
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("ignores the previous account’s late review and allows a sign-in change on denial", async () => {
  let resolveReview!: (response: Response) => void;
  const stale = new Promise<Response>((resolve) => {
    resolveReview = resolve;
  });
  const fetch = vi
    .fn()
    .mockReturnValueOnce(stale)
    .mockResolvedValueOnce(Response.json({ error: "denied" }, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  const manage = vi.fn();
  const view = render(
    <JoinTeam {...{ token, config, manage }} account={admin} />,
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  view.rerender(<JoinTeam {...{ token, config, manage }} account={owner} />);
  expect(await screen.findByRole("alert")).toBeTruthy();
  await act(async () => resolveReview(Response.json(review)));
  expect(screen.queryByText("Join team")).toBeNull();
  expect(screen.queryByText(workspace.name)).toBeNull();
  fireEvent.click(screen.getByText("Manage sign-in"));
  expect(manage).toHaveBeenCalledOnce();
});
it("never retries an unconfirmed acceptance or displays success", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(review))
    .mockRejectedValueOnce(Error("timeout"));
  vi.stubGlobal("fetch", fetch);
  render(<JoinTeam {...{ token, config }} account={admin} manage={vi.fn()} />);
  fireEvent.click(await screen.findByText("Join team"));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "couldn’t confirm",
  );
  expect(screen.queryByText("Go to Team")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    action: "workspaceAccept",
    wallet: admin.address,
    token,
  });
});
it("limits an admin to member management and sends the selected team and member IDs", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ teams: [workspace] }))
    .mockResolvedValueOnce(
      Response.json({ error: "Access removed" }, { status: 403 }),
    );
  vi.stubGlobal("fetch", fetch);
  render(
    <Workspaces
      account={admin}
      config={{ ...config, lendingOracle: config.address }}
    />,
  );
  fireEvent.click(screen.getByText("My teams"));
  await screen.findByText("Invite a member");
  for (const ownerAction of [
    "Make admin",
    "Make member",
    "Pay team member",
    "Rename team",
  ])
    expect(screen.queryByText(ownerAction)).toBeNull();
  expect(screen.getAllByText("Remove member")).toHaveLength(1);
  fireEvent.click(screen.getByText("Remove member"));
  fireEvent.click(screen.getByText("Confirm removal"));
  expect((await screen.findByRole("alert")).textContent).toBe("Access removed");
  expect(screen.queryByText(/worker@example.test/)).toBeNull();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    action: "workspaceRemove",
    target: "worker",
    id: workspace.id,
    wallet: admin.address,
  });
});
it("clears the previous directory immediately when switching wallets", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ teams: [workspace] }))
    .mockResolvedValueOnce(Response.json({ teams: [] }));
  vi.stubGlobal("fetch", fetch);
  const view = render(<Workspaces account={admin} config={config} />);
  fireEvent.click(screen.getByText("My teams"));
  await screen.findByText(/worker@example.test/);
  view.rerender(<Workspaces config={config} account={owner} />);
  expect(screen.queryByText(/worker@example.test/)).toBeNull();
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe(
    "Bearer " + owner.address,
  );
  expect(screen.queryByText(/worker@example.test/)).toBeNull();
});

it("lets an owner email an existing pending invitation and shows a rejected delivery with a usable fallback", async () => {
  const team = {
    ...workspace,
    role: "Owner",
    pending: [
      {
        id: "pending",
        email: "member@example.test",
        expires: review.expires,
        mail: "Link only",
      },
    ],
  };
  const data = { canEmail: true, teams: [team] };
  const link = "http://127.0.0.1:5173/#/join/" + token;
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({ ...data, mail: "Rejected", link }));
  vi.stubGlobal("fetch", request);
  render(<Workspaces account={owner} config={config} />);
  fireEvent.click(screen.getByText("My teams"));
  fireEvent.click(await screen.findByText("Confirm and send"));
  expect((await screen.findByRole("status")).textContent).toMatch(/rejected/);
  expect(screen.getByDisplayValue(link)).toBeTruthy();
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
    action: "workspaceResend",
    target: "pending",
    delivery: "email",
    id: "project",
  });
});

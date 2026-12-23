import { it, expect, vi, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import { teamStore } from "../../scripts/teams/store.mjs";
import { teamService } from "../../scripts/teams/service.mjs";

let store;
afterEach(() => store.close());
function setup(origin = "http://127.0.0.1:5173") {
  let now = Date.now();
  const send = vi.fn();
  store = teamStore(":memory:", randomBytes(32), () => now);
  const service = teamService({
    store,
    origin,
    localTeams: "links",
    mailer: { live: true, send },
  });
  const actor =
    (name) =>
    (action, data = {}, scope = "local") =>
      service({ wallet: name, id: name, emails: [name + "@test.org"] }, scope, {
        action: "workspace" + action,
        ...data,
      });
  return {
    owner: actor("owner"),
    dev: actor("dev"),
    other: actor("other"),
    send,
    expire: () => (now += 7 * 86400000),
  };
}
function token(result) {
  return { token: result.link.split("/").pop() };
}
it("isolates memberships and invitations by project, wallet, deployment and verified email", async () => {
  const { owner, dev, other, send } = setup();
  const { id } = await owner("Create", { name: "Delta" });
  await owner("Create", { name: "Gamma" });
  await expect(owner("Create", { name: " DELTA " })).rejects.toThrow();
  expect((await owner("List")).teams).toHaveLength(2);
  expect((await owner("List", {}, "other")).teams).toEqual([]);
  const issued = await owner("Invite", { id, email: "dev@test.org" });
  const invite = token(issued);
  await expect(dev("Accept", invite, "other")).rejects.toThrow();
  await expect(other("Accept", invite)).rejects.toThrow();
  await expect(
    other("Invite", { id, email: "dev@test.org" }),
  ).rejects.toThrow();
  expect(await dev("Review", invite)).toMatchObject({
    name: "Delta",
    treasury: "owner",
  });
  const joined = await dev("Accept", invite);
  expect(joined.teams).toHaveLength(1);
  expect(joined.teams[0].members).toEqual([
    expect.objectContaining({ role: "Member", wallet: "dev" }),
  ]);
  expect(JSON.stringify(joined)).not.toContain("owner@test.org");
  await expect(dev("Accept", invite)).rejects.toThrow();
  await expect(
    dev("Role", { id, target: joined.teams[0].members[0].id, role: "Admin" }),
  ).rejects.toThrow();
  await expect(
    dev("Invite", { id, email: "other@test.org" }),
  ).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it("restricts managers, revokes pending access on demotion, and supports removal and leaving", async () => {
  const { owner, dev, other } = setup();
  const { id } = await owner("Create", { name: "Delta" });
  const { teams } = await dev(
    "Accept",
    token(await owner("Invite", { id, email: "dev@test.org" })),
  );
  const target = teams[0].members[0].id;
  await owner("Role", { id, target, role: "Admin" });
  const first = token(await dev("Invite", { id, email: "other@test.org" }));
  await expect(dev("Rename", { id, name: "X" })).rejects.toThrow();
  const original = (await dev("List")).teams[0].members[0].id;
  await expect(dev("Remove", { id, target: original })).rejects.toThrow();
  await owner("Role", { id, target, role: "Member" });
  await expect(other("Accept", first)).rejects.toThrow();
  await owner("Role", { id, target, role: "Admin" });
  const next = await other(
    "Accept",
    token(await dev("Invite", { id, email: "other@test.org" })),
  );
  await dev("Remove", { id, target: next.teams[0].members[0].id });
  expect((await other("List")).teams).toEqual([]);
  await dev("Remove", { id, target });
  expect((await dev("List")).teams).toEqual([]);
  await expect(
    dev("Invite", { id, email: "other@test.org" }),
  ).rejects.toThrow();
  await expect(owner("Remove", { id, target: original })).rejects.toThrow();
});
it("expires, declines and revokes links without making them reusable", async () => {
  const { owner, dev, expire } = setup();
  const { id } = await owner("Create", { name: "Delta" });
  const invite = () => owner("Invite", { id, email: "dev@test.org" });
  const first = await invite();
  await owner("Revoke", { id, target: first.teams[0].pending[0].id });
  await expect(dev("Accept", token(first))).rejects.toThrow();
  const second = token(await invite());
  await dev("Decline", second);
  await expect(dev("Accept", second)).rejects.toThrow();
  const third = token(await invite());
  expire();
  await expect(dev("Accept", third)).rejects.toThrow();
  expect((await owner("List")).teams[0].pending).toEqual([]);
});
it("never enables workspaces on hosted origins", async () => {
  const { owner } = setup("https://example.test");
  await expect(owner("Create", { name: "X" })).rejects.toThrow();
});

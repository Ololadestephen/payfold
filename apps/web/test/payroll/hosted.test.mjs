import { it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { hostedServer } from "../../scripts/hosted/server.mjs";
import { teamStore } from "../../scripts/teams/store.mjs";
import { randomBytes } from "node:crypto";
it("serves only pilot assets and isolates authenticated wallet invitations from payments", async ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), "payfold-pilot-"));
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "pilot.html"), "team");
  onTestFinished(() => rmSync(root, { recursive: true }));
  const store = teamStore(":memory:", randomBytes(32)),
    origin = "https://payfold.heclab.xyz";
  const user = {
    wallet: "0x1111111111111111111111111111111111111111",
    id: "test",
    emails: ["admin@example.org"],
  };
  const verify = vi.fn(async () => user);
  const server = hostedServer({
    store,
    appId: "test",
    origin,
    verify,
    mailer: { live: true, treasury: user.wallet },
    root,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    store.close();
  });
  const url = "http://127.0.0.1:" + server.address().port;
  const { scope } = await (await fetch(url + "/pilot.json")).json();
  expect(await (await fetch(url + "/healthz")).text()).toBe("ok");
  for (const path of [
    "/local.json",
    "/server.mjs",
    "/data/test.sqlite",
    "/rpc",
  ])
    expect((await fetch(url + path)).status).toBe(404);
  function post(action, source = origin, extra = {}) {
    return fetch(url + "/api/team", {
      method: "POST",
      headers: {
        origin: source,
        "Content-Type": "application/json",
        Authorization: "Bearer fixture",
      },
      body: JSON.stringify({ scope, action, wallet: user.wallet, ...extra }),
    });
  }
  expect((await post("list", "https://example.org")).status).toBe(403);
  expect(verify).not.toHaveBeenCalled();
  expect(await (await post("list")).json()).toMatchObject({
    sent: [],
    canInvite: true,
  });
  for (const a of ["preparePayment", "confirmPayment", "paymentReceipt"])
    expect((await post(a)).status).toBe(403);
  expect((await post("challenge")).status).toBe(400);
  expect(
    (
      await post("challenge", origin, {
        purpose: "direct",
        delivery: "email",
        email: "worker@example.org",
        shares: "1",
      })
    ).status,
  ).toBe(200);
});

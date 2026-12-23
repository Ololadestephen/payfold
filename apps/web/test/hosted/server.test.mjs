import { it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { hostedServer } from "../../scripts/hosted/server.mjs";
import { teamStore } from "../../scripts/teams/store.mjs";
import { randomBytes } from "node:crypto";

function checkPolicy(response, production) {
  const directives = response.headers
    .get("content-security-policy")
    .split("; ");
  expect(directives).toEqual(
    expect.arrayContaining([
      "default-src 'self'",
      "script-src 'self' https://challenges.cloudflare.com",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      expect.stringMatching(/^frame-src https:\/\/auth\.privy\.io /),
    ]),
  );
  const connections = directives
    .find((d) => d.startsWith("connect-src "))
    .split(" ");
  expect(connections).toEqual(
    expect.arrayContaining([
      "'self'",
      "https://auth.privy.io",
      "wss://relay.walletconnect.com",
    ]),
  );
  expect(connections).not.toContain("*");
  for (const host of [
    "rpc.elysium.kinetiq.xyz",
    "rpc.montramarkets.xyz",
    "api.montramarkets.xyz",
  ])
    expect(connections.includes("https://" + host)).toBe(production);
  expect(response.headers.get("strict-transport-security")).toBe(
    "max-age=31536000",
  );
}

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
  checkPolicy(await fetch(url + "/"), false);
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
it("serves the release shell and authenticated team API without pilot or local data", async ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), "payfold-site-"));
  mkdirSync(join(root, "assets"));
  for (const file of [
    "index.html",
    "fold-art.svg",
    "react-bits-license.txt",
    "private.db",
  ])
    writeFileSync(join(root, file), file);
  const origin = "https://payfold.heclab.xyz";
  const store = teamStore(":memory:", randomBytes(32));
  const server = hostedServer({
    root,
    store,
    origin,
    appId: "test",
    production: { scope: "deployment" },
    mailer: { live: true },
    verify: async () => ({
      id: "member",
      wallet: "abc",
      emails: ["a@example.org"],
    }),
  });
  onTestFinished(() => {
    server.close();
    store.close();
    rmSync(root, { recursive: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  for (const file of ["/", "/fold-art.svg", "/react-bits-license.txt"]) {
    const res = await fetch(base + file);
    expect(res.status).toBe(200);
    expect(res.headers.get("strict-transport-security")).toBe(
      "max-age=31536000",
    );
  }
  const headRes = await fetch(base + "/", { method: "HEAD" });
  expect(headRes.status).toBe(200);
  checkPolicy(headRes, true);
  expect(await headRes.text()).toBe("");
  for (const file of [
    "/private.db",
    "/local.json",
    "/pilot.json",
    "/release.json",
  ])
    expect((await fetch(base + file)).status).toBe(404);
  const post = (scope) =>
    fetch(base + "/api/team", {
      method: "POST",
      headers: {
        origin,
        "Content-Type": "application/json",
        Authorization: "Bearer fixture",
      },
      body: JSON.stringify({ action: "workspaceCreate", scope, name: "Team" }),
    });
  expect((await post("wrong")).status).toBe(409);
  expect((await post("deployment")).status).toBe(200);
});

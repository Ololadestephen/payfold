import { afterEach, it, expect } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { generateKeyPair, SignJWT } from "jose";
import { config } from "../localFixture";
import { teamStore } from "../../scripts/teams/store.mjs";
import { privyVerifier } from "../../scripts/teams/identity.mjs";
const owner = {
  id: "did:privy:manager",
  wallet: config.payer,
  emails: ["owner@team.test"],
};
const employee = {
  id: "did:privy:member",
  wallet: config.recipient,
  emails: ["worker@team.test"],
};
const draft = {
  name: "Example worker",
  email: employee.emails[0],
  shares: "0.01",
};
const scope = config.deploymentBlockHash;
let db;
const key = randomBytes(32);
afterEach(() => {
  db?.close();
  db = undefined;
});
it("persists encrypted contacts across restarts, binds the inbox and admits one decision", () => {
  const dir = mkdtempSync(join(tmpdir(), "payfold-team-"));
  try {
    const path = join(dir, "team.sqlite");
    db = teamStore(path, key);
    const { id, token } = db.reserve(scope, owner, draft);
    expect(() => db.reserve(scope, owner, draft)).toThrow(/pending/);
    db.close();
    db = teamStore(path, key);
    for (const value of [token, draft.email, draft.name, owner.id])
      expect(readFileSync(path).includes(value)).toBe(false);
    expect(db.list(scope, employee).sent).toEqual([]);
    expect(() => db.respond(scope, owner, token, "review")).toThrow();
    expect(() => db.respond("other", owner, token, "review")).toThrow(
      /unavailable/,
    );
    for (const action of ["review", "accept", "decline"])
      expect(() => db.respond("other", employee, token, action)).toThrow(
        /earlier test session/,
      );
    expect(() => db.manage(scope, employee, id, "remove")).toThrow();
    expect(db.respond(scope, employee, token, "review").shares).toBe("0.01");
    const accepted = db.respond(scope, employee, token, "accept");
    expect(accepted.recipient).toBe(employee.wallet);
    expect(() => db.respond(scope, employee, token, "accept")).toThrow();
    expect(() => db.manage(scope, owner, id, "revoke")).toThrow();
    db.manage(scope, owner, id, "rename", "Worker");
    expect(db.list(scope, employee).received[0].name).toBe("Worker");
    db.manage(scope, owner, id, "remove");
    expect(db.list(scope, employee).received).toEqual([]);
  } finally {
    db.close();
    db = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
});
it("rejects revoked, declined, expired and cross-wallet attempts", () => {
  let now = 1;
  db = teamStore(":memory:", key, () => now);
  const first = db.reserve(scope, owner, draft);
  db.manage(scope, owner, first.id, "revoke");
  expect(() => db.respond(scope, employee, first.token, "accept")).toThrow();
  const next = db.reserve(scope, owner, draft);
  db.respond(scope, employee, next.token, "decline");
  expect(() => db.respond(scope, employee, next.token, "accept")).toThrow();
  const last = db.reserve(scope, owner, draft);
  expect(() =>
    db.respond(
      scope,
      { ...employee, wallet: owner.wallet },
      last.token,
      "accept",
    ),
  ).toThrow();
  now = last.expires;
  expect(() => db.respond(scope, employee, last.token, "accept")).toThrow();
});
it("verifies Privy identity, audience, linked wallet and expiry before using email", async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const verify = privyVerifier("payfold", publicKey);
  const token = (aud, exp) =>
    new SignJWT({
      linked_accounts: JSON.stringify([
        { type: "google_oauth", email: draft.email },
        {
          type: "wallet",
          chain_type: "ethereum",
          wallet_client_type: "privy",
          address: employee.wallet,
        },
      ]),
    })
      .setProtectedHeader({ alg: "ES256" })
      .setSubject(employee.id)
      .setIssuer("privy.io")
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(privateKey);
  const valid = await token("payfold", "5m");
  expect(await verify(valid, employee.wallet)).toEqual(employee);
  await expect(verify(valid, owner.wallet)).rejects.toThrow();
  await expect(
    verify(await token("wrong", "5m"), employee.wallet),
  ).rejects.toThrow();
  await expect(
    verify(await token("payfold", 1), employee.wallet),
  ).rejects.toThrow();
});

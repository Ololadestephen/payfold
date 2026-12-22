import { expect, it, vi, afterEach } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { randomBytes } from "node:crypto";
import { teamMailer } from "../../scripts/teams/mail.mjs";
import { teamStore } from "../../scripts/teams/store.mjs";
import { teamService } from "../../scripts/teams/service.mjs";
import { config } from "../localFixture";
const signer = privateKeyToAccount(generatePrivateKey());
const user = {
  wallet: signer.address,
  id: "owner",
  emails: ["owner@team.test"],
};
const input = {
  action: "challenge",
  email: "worker@team.test",
  name: "Worker",
  shares: "0.01",
};
const scope = config.deploymentBlockHash;
const origin = "http://127.0.0.1:5173";
const env = {
  PAYFOLD_MAIL: "resend",
  PAYFOLD_FROM: "pay@team.test",
  PAYFOLD_TREASURY: user.wallet,
  RESEND_API_KEY: "re_example",
};
let db;
afterEach(() => db.close());
function setup(mailer, options = {}) {
  let now = Date.now();
  db = teamStore(":memory:", randomBytes(32), () => now);
  const service = teamService({
    store: db,
    mailer,
    origin,
    clock: () => now,
    ...options,
  });
  const run = (body) => service(user, scope, body);
  async function proof() {
    const { message, nonce } = await run(input);
    expect(message).toContain(origin);
    expect(message).not.toContain(input.email);
    return {
      action: "issue",
      nonce,
      signature: await signer.signMessage({ message }),
    };
  }
  return { proof, run, service, expire: () => (now += 300001) };
}
it("keeps preview local, requires ownership and consumes each signature once", async () => {
  const request = vi.fn();
  const { run, proof, expire } = setup(teamMailer({}, request));
  const expired = await proof();
  expire();
  await expect(run(expired)).rejects.toThrow(/expired/);
  await expect(run({ ...(await proof()), signature: "0x00" })).rejects.toThrow(
    /signature/,
  );
  const once = await proof();
  const { link } = await run(once);
  expect(link).toMatch(/#\/join\/[0-9a-f]{64}$/);
  await expect(run(once)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
it("limits real delivery to the configured treasury and never reports delivery from API submission", async () => {
  const request = vi.fn(async () => Response.json({ id: "mail-id" }));
  const { run, proof, service } = setup(teamMailer(env, request));
  await expect(
    service({ ...user, wallet: config.recipient }, scope, input),
  ).rejects.toThrow(/treasury/);
  const signed = await proof();
  const result = await run(signed);
  expect(result.mail).toBe("Submitted");
  expect(result.invitation).toMatchObject({
    id: signed.nonce,
    state: "Pending",
    mail: "Submitted",
    email: input.email,
  });
  expect(result.invitation).toEqual((await run({ action: "list" })).sent[0]);
  expect(result.invitation).not.toHaveProperty("token");
  expect(request).toHaveBeenCalledOnce();
  const [, options] = request.mock.calls[0];
  expect(options.headers["Idempotency-Key"]).toMatch(/^payfold-invite-/);
  expect(JSON.parse(options.body).to).toEqual([input.email]);
  expect(options.body).not.toContain("0.01");
});
it("isolates local teams sharing a contributor and limits delivery to the configured sender", async () => {
  const request = vi.fn(async () => Response.json({ id: "mail-id" }));
  const recipient = vi.fn();
  const { service, run, proof } = setup(teamMailer(env, request), {
    localTeams: "links",
    payroll: { treasury: user.wallet, recipient },
  });
  const signerB = privateKeyToAccount(generatePrivateKey());
  const other = {
    id: "other",
    wallet: signerB.address,
    emails: ["other@team.test"],
  };
  const second = (body) => service(other, scope, body);
  const list = { action: "list" };
  const first = await run(await proof());
  expect(first.mail).toBe("Submitted");
  expect(await second(list)).toMatchObject({
    live: false,
    canInvite: true,
    sent: [],
  });
  await expect(
    second({ action: "revoke", id: first.invitation.id }),
  ).rejects.toThrow();
  await expect(second({ ...input, action: "preparePayment" })).rejects.toThrow(
    /treasury/,
  );
  expect(recipient).not.toHaveBeenCalled();
  const { nonce, message } = await second({ ...input, delivery: "email" });
  expect(message).toContain("Create a local preview only.");
  const issue = {
    action: "issue",
    nonce,
    signature: await signerB.signMessage({ message }),
  };
  await expect(run(issue)).rejects.toThrow(/expired/);
  const result = await second(issue);
  expect(result.mail).toBe("Preview");
  expect(request).toHaveBeenCalledOnce();
  const member = {
    id: "worker",
    wallet: config.recipient,
    emails: [input.email],
  };
  await service(member, scope, {
    action: "accept",
    token: result.link.split("/").pop(),
  });
  expect((await second(list)).sent).toMatchObject([
    { state: "Accepted", payer: other.wallet, recipient: member.wallet },
  ]);
  expect((await run(list)).sent).toEqual([first.invitation]);
  for (const action of ["rename", "remove"])
    await expect(run({ action, id: nonce, name: "Changed" })).rejects.toThrow();
});
it("ignores local team access on hosted origins", async () => {
  const { service } = setup(teamMailer(env, vi.fn()), {
    origin: "https://example.test",
    localTeams: "links",
  });
  const other = { ...user, wallet: config.recipient };
  expect((await service(other, scope, { action: "list" })).canInvite).toBe(
    false,
  );
  await expect(service(other, scope, input)).rejects.toThrow(/treasury/);
});
it("keeps uncertain sends visible and prevents accidental retries", async () => {
  const request = vi.fn().mockRejectedValue(Error("Timeout"));
  const { run, proof } = setup(teamMailer(env, request));
  expect(await run(await proof())).toMatchObject({
    mail: "Unconfirmed",
    invitation: { mail: "Unconfirmed" },
  });
  await expect(run(await proof())).rejects.toThrow(/pending/);
  expect(request).toHaveBeenCalledOnce();
  expect((await run({ action: "list" })).sent[0].mail).toBe("Unconfirmed");
});
it("binds a direct payment link to the verified mailbox without sending or drafting an invoice", async () => {
  const request = vi.fn();
  const { run, service } = setup(teamMailer(env, request));
  const { message, nonce } = await run({
    ...input,
    purpose: "direct",
    delivery: "link",
    name: undefined,
  });
  expect(message).toContain("Request a wallet for 0.01 Compute.");
  expect(message).toContain("local preview only");
  const { link } = await run({
    action: "issue",
    nonce,
    signature: await signer.signMessage({ message }),
  });
  expect(request).not.toHaveBeenCalled();
  const token = link.split("/").pop();
  const worker = {
    id: "employee",
    wallet: config.recipient,
    emails: [input.email],
  };
  await expect(run({ action: "accept", token })).rejects.toThrow();
  const accepted = await service(worker, scope, { action: "accept", token });
  expect(accepted).toMatchObject({
    purpose: "direct",
    recipient: worker.wallet,
    payer: user.wallet,
  });
  expect(accepted).not.toHaveProperty("reference");
  expect((await run({ action: "list" })).sent[0].recipient).toBe(worker.wallet);
  await expect(
    service(worker, scope, { action: "accept", token }),
  ).rejects.toThrow();
});
it("emails a wallet request without promising payment", async () => {
  const request = vi.fn(async () => Response.json({ id: "test" }));
  const { run } = setup(teamMailer(env, request));
  const { message, nonce } = await run({
    ...input,
    purpose: "direct",
    name: undefined,
  });
  const result = await run({
    action: "issue",
    nonce,
    signature: await signer.signMessage({ message }),
  });
  expect(result.invitation.purpose).toBe("direct");
  expect(result.link).toBeUndefined();
  expect(JSON.parse(request.mock.calls[0][1].body).text).toContain(
    "No funds have been sent",
  );
});

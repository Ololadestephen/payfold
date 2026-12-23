import { randomBytes } from "node:crypto";
import { it, expect, vi } from "vitest";
import { teamService } from "../../scripts/teams/service.mjs";
import { teamStore } from "../../scripts/teams/store.mjs";
import { teamMailer } from "../../scripts/teams/mail.mjs";
import { mainnetPayments } from "../../scripts/hosted/mainnetPayments.mjs";
import { settlementHash } from "../../src/network/settlement";
const origin = "https://payfold.heclab.xyz";
const scope = "0x" + "1".repeat(64);
const user = (id) => ({
  id,
  wallet: "0x" + id.repeat(40),
  emails: [id + "@example.org"],
});
it("lets independent treasuries send invitations and isolates drafts and confirmations", async ({
  onTestFinished,
}) => {
  const store = teamStore(":memory:", randomBytes(32));
  onTestFinished(() => store.close());
  const request = vi.fn(async () => Response.json({ id: "submitted" }));
  const mailer = teamMailer(
    {
      PAYFOLD_FROM: "payments@payfold.heclab.xyz",
      PAYFOLD_MAIL: "resend",
      RESEND_API_KEY: "re_fixture",
    },
    request,
    true,
  );
  const recipient = async () => user("3");
  const verify = vi
    .fn()
    .mockRejectedValueOnce(Error("Pending"))
    .mockResolvedValue(undefined);
  const service = teamService({
    origin,
    store,
    mailer,
    mainnet: true,
    payroll: { recipient, fork: { head: async () => 10n, verify } },
  });
  const a = user("1"),
    b = user("2");
  for (const owner of [a, b]) {
    const { id } = await service(owner, scope, {
      action: "workspaceCreate",
      name: "Office",
    });
    const invitation = {
      action: "workspaceInvite",
      id,
      email: "3@example.org",
      delivery: "email",
    };
    await expect(
      service(owner === a ? b : a, scope, invitation),
    ).rejects.toThrow();
    expect((await service(owner, scope, invitation)).mail).toBe("Submitted");
  }
  const draft = {
    action: "preparePayment",
    email: "3@example.org",
    shares: "0.01",
  };
  const { id } = await service(a, scope, draft);
  await expect(service(a, scope, draft)).rejects.toThrow(/matching payment/);
  expect((await service(b, scope, draft)).payer).toBe(b.wallet);
  const finish = { action: "confirmPayment", hash: "0x" + "a".repeat(64), id };
  await expect(service(b, scope, finish)).rejects.toThrow();
  await expect(service(a, scope, finish)).rejects.toThrow(/Pending/);
  expect(request).toHaveBeenCalledTimes(2);
  await service(a, scope, finish);
  await service(a, scope, finish);
  expect(request).toHaveBeenCalledTimes(3);
  const message = JSON.parse(request.mock.calls[2][1].body);
  expect(message.text).toContain(origin + "/#/paid/" + finish.hash);
  expect(message.text).not.toMatch(/test|fork/);
});
it("fails closed on missing release metadata and wrong RPC chain", async () => {
  expect(() => mainnetPayments({})).toThrow();
  const release = {
    PAYFOLD_BLOCK_HASH: scope,
    PAYFOLD_BLOCK: "1",
    PAYFOLD_RUNTIME_HASH: settlementHash,
    PAYFOLD_ADDRESS: user("1").wallet,
  };
  const node = {
    getChainId: () => 31337,
    getBlock: () => ({ number: 1n, hash: scope }),
    getCode: () => "0x",
    getBlockNumber: () => 2n,
  };
  const payments = mainnetPayments(release, [node, node]);
  await expect(payments.head(scope)).rejects.toThrow(/deployment/);
});

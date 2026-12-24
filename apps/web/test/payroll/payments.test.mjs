import { it, expect, vi } from "vitest";
import { randomBytes } from "node:crypto";
import {
  encodeFunctionData,
  encodeEventTopics,
  erc20Abi,
  parseEther,
  toHex,
} from "viem";
import { teamStore } from "../../scripts/teams/store.mjs";
import { teamService } from "../../scripts/teams/service.mjs";
import { teamMailer } from "../../scripts/teams/mail.mjs";
import { forkPayments } from "../../scripts/teams/forkPayment.mjs";
import { compute } from "../../src/lending/market";
import { config } from "../localFixture";
const scope = config.deploymentBlockHash;
const owner = {
  id: "payer",
  wallet: "0x1111111111111111111111111111111111111111",
  emails: ["owner@example.org"],
};
const member = {
  id: "employee",
  wallet: "0x2222222222222222222222222222222222222222",
  emails: ["employee@example.org"],
};
const prepare = {
  action: "preparePayment",
  shares: "0.01",
  email: member.emails[0],
};
const hash = toHex(12, { size: 32 }),
  blockHash = toHex(13, { size: 32 });
function setup(onTestFinished) {
  const store = teamStore(":memory:", randomBytes(32));
  onTestFinished(() => store.close());
  const value = parseEther("0.01"),
    from = owner.wallet,
    to = member.wallet;
  const log = {
    address: compute,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from, to },
    }),
    data: toHex(value, { size: 32 }),
  };
  const receipt = {
    transactionHash: hash,
    status: "success",
    blockNumber: 11n,
    blockHash,
    logs: [log],
  };
  const tx = {
    hash,
    blockHash,
    from,
    to: compute,
    value: 0n,
    input: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [to, value],
    }),
  };
  const node = {
    getBlockNumber: () => 10n,
    getTransactionReceipt: () => receipt,
    getTransaction: () => tx,
    getBlock: () => ({ hash: blockHash, number: 11n }),
  };
  const recipient = vi.fn(async () => member);
  const send = vi.fn(async () => new Response(null, { status: 403 }));
  const mailer = teamMailer(
    {
      PAYFOLD_MAIL: "resend",
      PAYFOLD_FROM: "sender@example.org",
      PAYFOLD_TREASURY: from,
      RESEND_API_KEY: "re_fixture",
    },
    send,
  );
  const service = teamService({
    store,
    origin: "http://127.0.0.1:5173",
    mailer,
    payroll: {
      recipient,
      treasury: from,
      fork: forkPayments(node, async () => ({ config })),
    },
  });
  return {
    run: (input, user = owner) => service(user, scope, input),
    send,
    recipient,
    receipt,
    tx,
  };
}
it("checks the treasury and a successful exact local transfer before sending any mail", async ({
  onTestFinished,
}) => {
  const { run, send, recipient, receipt, tx } = setup(onTestFinished);
  await expect(run(prepare, member)).rejects.toThrow();
  expect(recipient).not.toHaveBeenCalled();
  const { id } = await run(prepare);
  const finish = { action: "confirmPayment", hash, id };
  for (const [obj, key, bad] of [
    [tx, "input", "0x"],
    [tx, "from", member.wallet],
    [receipt, "logs", []],
    [receipt, "blockHash", hash],
    [receipt, "blockNumber", 10n],
    [receipt, "status", "reverted"],
  ]) {
    const original = obj[key];
    obj[key] = bad;
    await expect(run(finish)).rejects.toThrow();
    obj[key] = original;
  }
  expect(send).not.toHaveBeenCalled();
  expect((await run(finish)).mail).toBe("Rejected");
  expect((await run(finish)).hash).toBe(hash);
  await expect(
    run({ ...finish, id: (await run(prepare)).id }),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1].body).text).toContain(
    "#/paid/" + hash,
  );
  const read = { action: "paymentReceipt", hash };
  for (const wrong of [
    owner,
    { ...member, id: "other" },
    { ...member, emails: owner.emails },
  ])
    await expect(run(read, wrong)).rejects.toThrow();
  expect((await run(read, member)).recipient).toBe(member.wallet);
});
it("records a single payment on simultaneous confirmations and lost mail response", async ({
  onTestFinished,
}) => {
  const { run, send } = setup(onTestFinished);
  send.mockRejectedValue(Error());
  const finish = {
    action: "confirmPayment",
    hash,
    id: (await run(prepare)).id,
  };
  await Promise.allSettled([run(finish), run(finish)]);
  expect(send).toHaveBeenCalledTimes(1);
  expect((await run({ action: "list" })).payments[0]).toMatchObject({
    hash,
    mail: "Unconfirmed",
  });
});

it("tracks when the recipient signs in and supports rate-limited notification resends", async ({
  onTestFinished,
}) => {
  let now = 1_700_000_000_000;
  const store = teamStore(":memory:", randomBytes(32), () => now);
  onTestFinished(() => store.close());
  const value = parseEther("0.01");
  const from = owner.wallet;
  const to = member.wallet;
  const receipt = {
    transactionHash: hash,
    status: "success",
    blockNumber: 11n,
    blockHash,
    logs: [
      {
        address: compute,
        topics: encodeEventTopics({
          abi: erc20Abi,
          eventName: "Transfer",
          args: { from, to },
        }),
        data: toHex(value, { size: 32 }),
      },
    ],
  };
  const tx = {
    hash,
    blockHash,
    from,
    to: compute,
    value: 0n,
    input: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [to, value],
    }),
  };
  const node = {
    getBlockNumber: () => 10n,
    getTransactionReceipt: () => receipt,
    getTransaction: () => tx,
    getBlock: () => ({ hash: blockHash, number: 11n }),
  };
  const send = vi.fn(async () => Response.json({ id: "mail-ok" }));
  const mailer = teamMailer(
    {
      PAYFOLD_MAIL: "resend",
      PAYFOLD_FROM: "sender@example.org",
      PAYFOLD_TREASURY: from,
      RESEND_API_KEY: "re_fixture",
    },
    send,
  );
  const service = teamService({
    store,
    origin: "http://127.0.0.1:5173",
    mailer,
    clock: () => now,
    payroll: {
      recipient: async () => member,
      treasury: from,
      fork: forkPayments(node, async () => ({ config })),
    },
  });

  const { id } = await service(owner, scope, prepare);
  // Cannot resend before payment is verified
  await expect(
    service(owner, scope, { action: "resendPayment", id }),
  ).rejects.toThrow(/Verify the payment/);

  await service(owner, scope, { action: "confirmPayment", id, hash });
  expect(
    (await service(owner, scope, { action: "list" })).payments[0]
      .recipientSeenAt,
  ).toBeUndefined();

  // Cooldown blocks immediate resend after a successful send
  await expect(
    service(owner, scope, { action: "resendPayment", id }),
  ).rejects.toThrow(/Wait a minute/);

  // After 60s, resend succeeds with a distinct Idempotency-Key (works for walletAuth senders too)
  now += 61_000;
  const resent1 = await service(
    { ...owner, walletAuth: true },
    scope,
    { action: "resendPayment", id },
  );
  expect(resent1.resendCount).toBe(1);
  expect(resent1.mail).toBe("Submitted");
  expect(send.mock.calls[0][1].headers["Idempotency-Key"]).toBe(
    "payfold-invite-" + id,
  );
  expect(send.mock.calls[1][1].headers["Idempotency-Key"]).toBe(
    "payfold-invite-" + id + "-r1",
  );

  // Cap at 3 resends
  now += 61_000;
  await service(owner, scope, { action: "resendPayment", id });
  now += 61_000;
  await service(owner, scope, { action: "resendPayment", id });
  now += 61_000;
  await expect(
    service(owner, scope, { action: "resendPayment", id }),
  ).rejects.toThrow(/resend limit reached/);

  // Recipient signs into Payfold and calls list -> marks recipientSeenAt automatically
  now += 5_000;
  await service(member, scope, { action: "list" });
  const afterSignIn = (await service(owner, scope, { action: "list" }))
    .payments[0];
  expect(afterSignIn.recipientSeenAt).toBe(now);
});

it("marks recipient signed in from either checkIn on any page or on-chain wallet activity", async ({
  onTestFinished,
}) => {
  let now = 1_700_000_000_000;
  let recipientNonce = 0;
  const store = teamStore(":memory:", randomBytes(32), () => now);
  onTestFinished(() => store.close());
  const value = parseEther("0.01");
  const from = owner.wallet;
  const to = member.wallet;
  const receipt = {
    transactionHash: hash,
    status: "success",
    blockNumber: 11n,
    blockHash,
    logs: [
      {
        address: compute,
        topics: encodeEventTopics({
          abi: erc20Abi,
          eventName: "Transfer",
          args: { from, to },
        }),
        data: toHex(value, { size: 32 }),
      },
    ],
  };
  const tx = {
    hash,
    blockHash,
    from,
    to: compute,
    value: 0n,
    input: encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [to, value],
    }),
  };
  const node = {
    getBlockNumber: () => 10n,
    getTransactionReceipt: () => receipt,
    getTransaction: () => tx,
    getBlock: () => ({ hash: blockHash, number: 11n }),
    getTransactionCount: async () => recipientNonce,
  };
  const send = vi.fn(async () => Response.json({ id: "mail-ok" }));
  const mailer = teamMailer(
    {
      PAYFOLD_MAIL: "resend",
      PAYFOLD_FROM: "sender@example.org",
      PAYFOLD_TREASURY: from,
      RESEND_API_KEY: "re_fixture",
    },
    send,
  );
  const service = teamService({
    store,
    origin: "http://127.0.0.1:5173",
    mailer,
    clock: () => now,
    payroll: {
      recipient: async () => member,
      treasury: from,
      fork: forkPayments(node, async () => ({ config })),
    },
  });

  const { id } = await service(owner, scope, prepare);
  await service(owner, scope, { action: "confirmPayment", id, hash });
  expect(
    (await service(owner, scope, { action: "list" })).payments[0]
      .recipientSeenAt,
  ).toBeUndefined();

  // Recipient signs an on-chain transaction (e.g., Lending) -> detected on next list
  recipientNonce = 2;
  now += 10_000;
  expect(
    (await service(owner, scope, { action: "list" })).payments[0]
      .recipientSeenAt,
  ).toBe(now);

  // checkIn also marks recipientSeenAt even when nonce is 0
  const hash2 = toHex(22, { size: 32 });
  recipientNonce = 0;
  receipt.transactionHash = hash2;
  tx.hash = hash2;
  const second = await service(owner, scope, prepare);
  await service(owner, scope, { action: "confirmPayment", id: second.id, hash: hash2 });
  expect(
    (await service(owner, scope, { action: "list" })).payments.find(
      (p) => p.id === second.id,
    )?.recipientSeenAt,
  ).toBeUndefined();
  now += 5_000;
  await service(member, scope, { action: "checkIn" });
  expect(
    (await service(owner, scope, { action: "list" })).payments.find(
      (p) => p.id === second.id,
    )?.recipientSeenAt,
  ).toBe(now);
});

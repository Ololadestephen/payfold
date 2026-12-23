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

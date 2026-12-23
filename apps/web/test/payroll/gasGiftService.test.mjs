import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { encodeEventTopics, encodeAbiParameters, encodeFunctionData, erc20Abi } from "viem";
import { describe, expect, it, vi } from "vitest";
import { abi } from "../../src/abi.ts";
import { compute } from "../../src/lending/market.ts";
import { forkPayments, verifyTransfer } from "../../scripts/teams/forkPayment.mjs";
import { teamMailer } from "../../scripts/teams/mail.mjs";
import { teamService } from "../../scripts/teams/service.mjs";
import { teamStore } from "../../scripts/teams/store.mjs";

const payfold = "0x000000000000000000000000000000000000f01d";
const payer = "0x0000000000000000000000000000000000000001";
const recipient = "0x0000000000000000000000000000000000000002";
const txHash = "0x" + "aa".repeat(32);
const blockHash = "0x" + "bb".repeat(32);

function transferLog(from, to, value) {
  return {
    address: compute,
    topics: encodeEventTopics({
      abi: erc20Abi,
      eventName: "Transfer",
      args: { from, to },
    }),
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  };
}

function directPaymentLog(sender, to, shares, nativeGift) {
  return {
    address: payfold,
    topics: encodeEventTopics({
      abi,
      eventName: "DirectPayment",
      args: { sender, recipient: to },
    }),
    data: encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint256" }],
      [shares, nativeGift],
    ),
  };
}

function fakeNode(tx, logs) {
  return {
    getTransaction: async () => tx,
    getTransactionReceipt: async () => ({
      status: "success",
      transactionHash: txHash,
      blockNumber: 12n,
      blockHash,
      logs,
    }),
    getBlock: async () => ({ number: 12n, hash: blockHash }),
  };
}

describe("email payroll verifier and mail stub with optional HYPE", () => {
  it("verifies Payfold.sendCompute with HYPE gift and rejects mismatched value", async () => {
    const shares = 50_000_000_000_000_000n;
    const gift = 10_000_000_000_000_000n;
    const tx = {
      hash: txHash,
      blockHash,
      from: payer,
      to: payfold,
      value: gift,
      input: encodeFunctionData({
        abi,
        functionName: "sendCompute",
        args: [recipient, shares, gift],
      }),
    };
    const logs = [
      transferLog(payer, recipient, shares),
      directPaymentLog(payer, recipient, shares, gift),
    ];
    const proof = await verifyTransfer(
      fakeNode(tx, logs),
      { head: "10", payer, recipient, shares: "0.05", nativeGift: "0.01" },
      txHash,
      payfold,
    );
    expect(proof.nativeGift).toBe(gift);

    // Mismatched tx.value fails closed
    await expect(
      verifyTransfer(
        fakeNode({ ...tx, value: gift - 1n }, logs),
        { head: "10", payer, recipient, shares: "0.05", nativeGift: "0.01" },
        txHash,
        payfold,
      ),
    ).rejects.toThrow(/doesn’t match/);

    // Explicit zero gift rejects a contract tx that sent positive HYPE
    await expect(
      verifyTransfer(
        fakeNode(tx, logs),
        { head: "10", payer, recipient, shares: "0.05", nativeGift: "0" },
        txHash,
        payfold,
      ),
    ).rejects.toThrow(/doesn’t match/);
  });

  it("reconciles an un-locked prepared email payment with HYPE gift from the original tx hash alone", async ({
    onTestFinished,
  }) => {
    const store = teamStore(":memory:", randomBytes(32));
    onTestFinished(() => store.close());
    const shares = 50_000_000_000_000_000n;
    const gift = 5_000_000_000_000_000n;
    const scope = "0x" + "1".repeat(64);
    const tx = {
      hash: txHash,
      blockHash,
      from: payer,
      to: payfold,
      value: gift,
      input: encodeFunctionData({
        abi,
        functionName: "sendCompute",
        args: [recipient, shares, gift],
      }),
    };
    const logs = [
      transferLog(payer, recipient, shares),
      directPaymentLog(payer, recipient, shares, gift),
    ];
    const node = {
      ...fakeNode(tx, logs),
      getBlockNumber: async () => 10n,
    };
    const sent = [];
    const mailer = teamMailer(
      {
        PAYFOLD_MAIL: "resend",
        PAYFOLD_FROM: "payments@payfold.heclab.xyz",
        PAYFOLD_TREASURY: payer,
        RESEND_API_KEY: "re_test_key",
      },
      async (_url, init) => {
        sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ id: "msg-rec" }), { status: 200 });
      },
      true,
    );
    const owner = { id: "payer-id", wallet: payer, emails: ["payer@example.com"] };
    const member = { id: "member-id", wallet: recipient, emails: ["user@example.com"] };
    const service = teamService({
      store,
      origin: "https://payfold.heclab.xyz",
      mailer,
      payroll: {
        recipient: async () => member,
        treasury: payer,
        fork: forkPayments(node, async () => ({
          config: { address: payfold, deploymentBlockHash: scope },
        })),
      },
    });

    // Prepared without pre-locking a gift (as SendPayment/EmailPayroll do before TransferForm).
    const prepared = await service(owner, scope, {
      action: "preparePayment",
      email: member.emails[0],
      shares: "0.05",
    });

    // Recover using ONLY { id, hash } (no localStorage / no client nativeGift).
    const recovered = await service(owner, scope, {
      action: "confirmPayment",
      id: prepared.id,
      hash: txHash,
    });
    expect(recovered.hash).toBe(txHash);
    expect(recovered.nativeGift).toBe("0.005");
    expect(recovered.mail).toBe("Submitted");
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("0.05 Compute");
    expect(sent[0].text).toContain("0.005 HYPE");
  });

  it("mentions HYPE in mail only when confirmed positive and never promises a transaction count", async () => {
    const sent = [];
    const stubFetch = vi.fn(async (_url, init) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: "msg-1" }), { status: 200 });
    });
    const mailer = teamMailer(
      {
        PAYFOLD_MAIL: "resend",
        PAYFOLD_FROM: "payments@payfold.heclab.xyz",
        RESEND_API_KEY: "re_test_key",
      },
      stubFetch,
      true,
    );

    // Zero-gift payment mentions NO HYPE
    const status0 = await mailer.send({
      email: "user@example.com",
      payer,
      id: "id-0",
      link: "https://payfold.heclab.xyz/#/paid/" + txHash,
      hash: txHash,
      shares: "0.05",
    });
    assert.equal(status0, "Submitted");
    expect(sent[0].text).not.toMatch(/HYPE/i);

    // Confirmed HYPE gift mentions exact HYPE and promises no fixed tx count
    const status1 = await mailer.send({
      email: "user@example.com",
      payer,
      id: "id-1",
      link: "https://payfold.heclab.xyz/#/paid/" + txHash,
      hash: txHash,
      shares: "0.05",
      nativeGift: "0.01",
    });
    assert.equal(status1, "Submitted");
    expect(sent[1].text).toContain("0.01 HYPE");
    expect(sent[1].text).not.toMatch(/\d+ transactions/i);
  });
});

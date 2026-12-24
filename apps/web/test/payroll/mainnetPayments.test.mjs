import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  parseEther,
} from "viem";
import { abi } from "../../src/abi";
import { compute } from "../../src/lending/market";
import { settlementHash } from "../../src/network/settlement";

const PAYFOLD_CODE = "0x6001600055";
const COMPUTE_CODE = "0x6002600055";
const COMPUTE_HASH =
  "0xb9435a6c6991b6213b6ee22c7867070b2f182c67d368dd84428031cf38f15c90";

vi.mock("viem", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    keccak256: (value, to) => {
      if (value === PAYFOLD_CODE) return settlementHash;
      if (value === COMPUTE_CODE) return COMPUTE_HASH;
      return actual.keccak256(value, to);
    },
  };
});

const { mainnetPayments } = await import(
  "../../scripts/hosted/mainnetPayments.mjs"
);
const { teamService } = await import("../../scripts/teams/service.mjs");
const { teamStore } = await import("../../scripts/teams/store.mjs");
const { teamMailer } = await import("../../scripts/teams/mail.mjs");

const origin = "https://payfold.heclab.xyz";
const scope = "0x" + "1".repeat(64);
const payfold = "0x000000000000000000000000000000000000f01d";
const payer = {
  id: "payer-1",
  wallet: "0x1111111111111111111111111111111111111111",
  emails: ["payer@example.org"],
};
const recipientUser = {
  id: "member-3",
  wallet: "0x3333333333333333333333333333333333333333",
  emails: ["member@example.org"],
};
const release = {
  PAYFOLD_BLOCK_HASH: scope,
  PAYFOLD_BLOCK: "1",
  PAYFOLD_RUNTIME_HASH: settlementHash,
  PAYFOLD_ADDRESS: payfold,
};

function makeReader({
  txHash,
  txBlockNumber = 12n,
  txBlockHash = "0x" + "c".repeat(64),
  finalizedNumber = 12n,
  finalizedHash = txBlockHash,
  latestNumber = 14n,
  shares = parseEther("0.05"),
  giftWei = parseEther("0.005"),
}) {
  const tx = {
    hash: txHash,
    blockHash: txBlockHash,
    from: payer.wallet,
    to: payfold,
    value: giftWei,
    input: encodeFunctionData({
      abi,
      functionName: "sendCompute",
      args: [recipientUser.wallet, shares, giftWei],
    }),
  };
  const receipt = {
    status: "success",
    transactionHash: txHash,
    blockNumber: txBlockNumber,
    blockHash: txBlockHash,
    logs: [
      {
        address: compute,
        topics: encodeEventTopics({
          abi: erc20Abi,
          eventName: "Transfer",
          args: { from: payer.wallet, to: recipientUser.wallet },
        }),
        data: encodeAbiParameters([{ type: "uint256" }], [shares]),
      },
      {
        address: payfold,
        topics: encodeEventTopics({
          abi,
          eventName: "DirectPayment",
          args: { sender: payer.wallet, recipient: recipientUser.wallet },
        }),
        data: encodeAbiParameters(
          [{ type: "uint256" }, { type: "uint256" }],
          [shares, giftWei],
        ),
      },
    ],
  };
  return {
    getChainId: async () => 99901,
    getBlock: async (arg) => {
      if (arg?.blockTag === "finalized")
        return { number: finalizedNumber, hash: finalizedHash };
      if (arg?.blockNumber === 1n) return { number: 1n, hash: scope };
      return { number: txBlockNumber, hash: txBlockHash };
    },
    getCode: async ({ address }) => {
      if (isAddressEqual(address, payfold)) return PAYFOLD_CODE;
      if (isAddressEqual(address, compute)) return COMPUTE_CODE;
      return "0x";
    },
    getBlockNumber: async () => latestNumber,
    getTransaction: async () => tx,
    getTransactionReceipt: async () => receipt,
  };
}

describe("hosted mainnet dual-RPC payment verification", () => {
  it("returns the verified HYPE gift proof and preserves it in SQLite and email", async ({
    onTestFinished,
  }) => {
    const store = teamStore(":memory:", randomBytes(32));
    onTestFinished(() => store.close());
    const txHash = "0x" + "b".repeat(64);
    const giftWei = parseEther("0.005");
    const readerA = makeReader({
      txHash,
      giftWei,
      finalizedNumber: 10n,
      finalizedHash: "0x" + "a".repeat(64),
      latestNumber: 10n,
    });
    const readerB = makeReader({
      txHash,
      giftWei,
      finalizedNumber: 10n,
      finalizedHash: "0x" + "a".repeat(64),
      latestNumber: 10n,
    });
    const payments = mainnetPayments(release, [readerA, readerB]);

    const sendMail = vi.fn(async () => Response.json({ id: "mail-1" }));
    const mailer = teamMailer(
      {
        PAYFOLD_FROM: "payments@payfold.heclab.xyz",
        PAYFOLD_MAIL: "resend",
        RESEND_API_KEY: "re_fixture",
      },
      sendMail,
      true,
    );
    const service = teamService({
      origin,
      store,
      mailer,
      mainnet: true,
      payroll: { recipient: async () => recipientUser, fork: payments },
    });

    const prepared = await service(payer, scope, {
      action: "preparePayment",
      email: recipientUser.emails[0],
      shares: "0.05",
    });

    // Advance latest & finalized head so block 12 is finalized on both RPCs.
    const finalizedA = makeReader({ txHash, giftWei, finalizedNumber: 12n, latestNumber: 14n });
    const finalizedB = makeReader({ txHash, giftWei, finalizedNumber: 12n, latestNumber: 14n });
    Object.assign(readerA, finalizedA);
    Object.assign(readerB, finalizedB);

    const directProof = await payments.verify(
      scope,
      {
        head: "10",
        payer: payer.wallet,
        recipient: recipientUser.wallet,
        shares: "0.05",
        nativeGift: "0.005",
      },
      txHash,
    );
    expect(directProof).toEqual({
      hash: "0x" + "c".repeat(64),
      blockNumber: 12n,
      nativeGift: giftWei,
    });

    const confirmed = await service(payer, scope, {
      action: "confirmPayment",
      id: prepared.id,
      hash: txHash,
      nativeGift: "0.005",
    });
    expect(confirmed.hash).toBe(txHash);
    expect(confirmed.nativeGift).toBe("0.005");
    expect(confirmed.mail).toBe("Submitted");

    const listed = await service(payer, scope, { action: "list" });
    expect(listed.payments[0].nativeGift).toBe("0.005");

    expect(sendMail).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(sendMail.mock.calls[0][1].body);
    expect(payload.text).toContain("0.05 Compute");
    expect(payload.text).toContain("0.005 HYPE");
  });

  it("confirms on dual-RPC inclusion before L1 finality while rejecting endpoint lag or disagreement", async () => {
    const txHash = "0x" + "d".repeat(64);
    const draft = {
      head: "10",
      payer: payer.wallet,
      recipient: recipientUser.wallet,
      shares: "0.05",
      nativeGift: "0.005",
    };

    // Included on both RPCs (latest >= 12) even before L1 finalized reaches 12 -> succeeds!
    const includedBeforeFinality = mainnetPayments(release, [
      makeReader({ txHash, finalizedNumber: 10n, finalizedHash: "0x" + "a".repeat(64), latestNumber: 14n }),
      makeReader({ txHash, finalizedNumber: 10n, finalizedHash: "0x" + "a".repeat(64), latestNumber: 13n }),
    ]);
    await expect(
      includedBeforeFinality.verify(scope, draft, txHash),
    ).resolves.toMatchObject({
      blockNumber: 12n,
      nativeGift: parseEther("0.005"),
    });

    // Lagging latest head on one endpoint (block 12 not yet covered by latest 11) -> 409
    const lagging = mainnetPayments(release, [
      makeReader({ txHash, finalizedNumber: 10n, finalizedHash: "0x" + "a".repeat(64), latestNumber: 14n }),
      makeReader({ txHash, finalizedNumber: 10n, finalizedHash: "0x" + "a".repeat(64), latestNumber: 11n }),
    ]);
    await expect(lagging.verify(scope, draft, txHash)).rejects.toThrow(
      /confirmation pending/,
    );

    // Disagreement on block hash across endpoints -> 409
    const splitBlock = mainnetPayments(release, [
      makeReader({ txHash, txBlockHash: "0x" + "c".repeat(64) }),
      makeReader({ txHash, txBlockHash: "0x" + "e".repeat(64) }),
    ]);
    await expect(splitBlock.verify(scope, draft, txHash)).rejects.toThrow(
      /confirmation pending/,
    );

    // Disagreement on verified nativeGift across endpoints during hash-only recovery -> 409
    const splitGift = mainnetPayments(release, [
      makeReader({ txHash, giftWei: parseEther("0.005") }),
      makeReader({ txHash, giftWei: parseEther("0.006") }),
    ]);
    await expect(
      splitGift.verify(scope, { ...draft, nativeGift: undefined }, txHash),
    ).rejects.toThrow(/confirmation pending/);

    // Missing finalized tag on one restarted RPC succeeds ONLY when it matches the other RPC's finalized block hash
    const finHash = "0x" + "f".repeat(64);
    const baseMissing = makeReader({ txHash, finalizedNumber: 12n, finalizedHash: finHash });
    const restartedReader = {
      ...baseMissing,
      getBlock: async (arg) => {
        if (arg?.blockTag === "finalized")
          throw new Error("finalized block not found");
        if (arg?.blockNumber === 1n) return { number: 1n, hash: scope };
        if (arg?.blockNumber === 12n) return { number: 12n, hash: finHash };
        return baseMissing.getBlock(arg);
      },
    };
    const healthyReader = makeReader({ txHash, finalizedNumber: 12n, finalizedHash: finHash, txBlockHash: finHash });
    const resilient = mainnetPayments(release, [restartedReader, healthyReader]);
    expect(await resilient.head(scope)).toBe(14n);
    const restartedMismatch = {
      ...restartedReader,
      getBlock: async (arg) => {
        if (arg?.blockTag === "finalized")
          throw new Error("finalized block not found");
        if (arg?.blockNumber === 1n) return { number: 1n, hash: scope };
        if (arg?.blockNumber === 12n) return { number: 12n, hash: "0x" + "9".repeat(64) };
        return baseMissing.getBlock(arg);
      },
    };
    await expect(
      mainnetPayments(release, [restartedMismatch, healthyReader]).head(scope),
    ).rejects.toThrow(/deployment not verified/);
  });
});

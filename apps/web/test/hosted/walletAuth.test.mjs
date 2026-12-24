import { it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";
import { hostedServer } from "../../scripts/hosted/server.mjs";
import { teamStore } from "../../scripts/teams/store.mjs";
import { walletAuthenticator } from "../../scripts/teams/walletAuth.mjs";

const sender = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const otherWallet = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const recipientWallet = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const scope = ("0x" + "11".repeat(32));
const txHash = ("0x" + "aa".repeat(32));

it("authenticates browser wallets via single-use signatures, blocks spam/workspaces, and completes email payments", async ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), "payfold-wallet-auth-"));
  mkdirSync(join(root, "assets"));
  for (const file of ["index.html", "fold-art.svg", "react-bits-license.txt"])
    writeFileSync(join(root, file), file);
  const key = randomBytes(32);
  const origin = "https://payfold.heclab.xyz";
  const store = teamStore(":memory:", key);
  const walletAuth = walletAuthenticator({ origin, key });

  let funded = false;
  const recipient = vi.fn(async (email) => ({
    id: "did:privy:recipient-" + email,
    wallet: recipientWallet,
  }));
  const sendMail = vi.fn(async () => "Submitted");
  const server = hostedServer({
    root,
    store,
    origin,
    appId: "test",
    mailer: { live: true, send: sendMail },
    verify: vi.fn(async () => {
      throw Error("Privy verifier should not be called for wallet tokens");
    }),
    production: {
      scope,
      walletAuth,
      payroll: {
        recipient,
        fork: {
          head: async () => 100n,
          hasCompute: async () => funded,
          verify: async (_scope, _draft, hash) => ({
            hash,
            blockNumber: 101n,
            nativeGift: 0n,
          }),
        },
      },
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    store.close();
    rmSync(root, { recursive: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;

  function call(body, token, source = origin) {
    return fetch(base + "/api/team", {
      method: "POST",
      headers: {
        origin: source,
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  // Wrong origin rejected before challenge
  expect(
    (
      await call(
        { action: "walletChallenge", scope, wallet: sender.address },
        undefined,
        "https://evil.example",
      )
    ).status,
  ).toBe(403);

  // Issue challenge & sign with real wallet key
  const chRes = await call({
    action: "walletChallenge",
    scope,
    wallet: sender.address,
  });
  expect(chRes.status).toBe(200);
  const { nonce, message } = await chRes.json();
  expect(message).toContain(sender.address);
  expect(message).toContain(
    "This message does not approve a token transfer or payment.",
  );

  const signature = await sender.signMessage({ message });
  const verRes = await call({
    action: "walletVerify",
    scope,
    wallet: sender.address,
    nonce,
    signature,
  });
  expect(verRes.status).toBe(200);
  const { token } = await verRes.json();
  expect(token.startsWith("pfw1.")).toBe(true);

  // Replay of same nonce must fail
  expect(
    (
      await call({
        action: "walletVerify",
        scope,
        wallet: sender.address,
        nonce,
        signature,
      })
    ).status,
  ).toBe(401);

  // Tampered token or mismatched wallet must fail
  expect(
    (
      await call(
        { action: "list", scope, wallet: sender.address },
        token + "x",
      )
    ).status,
  ).toBe(401);
  expect(
    (await call({ action: "list", scope, wallet: otherWallet }, token)).status,
  ).toBe(401);

  // Workspace & invitation actions must be blocked (403) for wallet-auth sessions
  for (const action of ["workspaceCreate", "challenge", "paymentReceipt"]) {
    expect(
      (await call({ action, scope, wallet: sender.address }, token)).status,
    ).toBe(403);
  }

  // Anti-spam: unfunded browser wallet cannot trigger Privy recipient pregeneration
  const unfundedRes = await call(
    {
      action: "preparePayment",
      scope,
      wallet: sender.address,
      email: "alice@example.com",
      shares: "0.05",
    },
    token,
  );
  expect(unfundedRes.status).toBe(400);
  expect((await unfundedRes.json()).error).toMatch(/need at least 0\.05 Compute/);
  expect(recipient).not.toHaveBeenCalled();

  // Funded browser wallet prepares, lists, and confirms an email payment
  funded = true;
  const prepRes = await call(
    {
      action: "preparePayment",
      scope,
      wallet: sender.address,
      email: "alice@example.com",
      shares: "0.05",
    },
    token,
  );
  expect(prepRes.status).toBe(200);
  const draft = await prepRes.json();
  expect(draft.recipient).toBe(recipientWallet);
  expect(draft.payer).toBe(sender.address);
  expect(recipient).toHaveBeenCalledWith("alice@example.com");

  const listRes = await call(
    { action: "list", scope, wallet: sender.address },
    token,
  );
  expect(listRes.status).toBe(200);
  const listData = await listRes.json();
  expect(listData.canInvite).toBe(false);
  expect(listData.payments).toHaveLength(1);

  const confirmRes = await call(
    {
      action: "confirmPayment",
      scope,
      wallet: sender.address,
      id: draft.id,
      hash: txHash,
    },
    token,
  );
  expect(confirmRes.status).toBe(200);
  expect((await confirmRes.json()).mail).toBe("Submitted");
  expect(sendMail).toHaveBeenCalledTimes(1);
});

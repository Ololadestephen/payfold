import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import {
  getAddress,
  isAddress,
  isAddressEqual,
  recoverMessageAddress,
  zeroAddress,
} from "viem";
import { requireTeam, TeamError } from "./identity.mjs";

const TOKEN_PREFIX = "pfw1.";
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_CHALLENGES = 500;

function validWallet(input) {
  requireTeam(
    typeof input === "string" && isAddress(input) && input !== zeroAddress,
    "Connect a valid wallet address.",
  );
  return getAddress(input);
}

function signPayload(key, encoded) {
  return createHmac("sha256", key)
    .update("payfold-wallet-session-v1|" + encoded)
    .digest("base64url");
}

export function walletAuthenticator({ origin, key, clock = Date.now }) {
  requireTeam(Buffer.isBuffer(key) && key.length === 32, "Invalid session key.");
  const challenges = new Map();

  function challenge(scope, walletInput) {
    const wallet = validWallet(walletInput);
    const now = clock();
    for (const [id, item] of challenges) {
      if (item.expires <= now) challenges.delete(id);
    }
    requireTeam(
      challenges.size < MAX_CHALLENGES,
      "Try again in a few minutes.",
      429,
    );
    const nonce = randomUUID();
    const expires = now + CHALLENGE_TTL_MS;
    const message = [
      "Payfold wallet session",
      origin,
      "Wallet: " + wallet,
      "Sign in to prepare and track email payments.",
      "This message does not approve a token transfer or payment.",
      "Deployment: " + scope,
      "Expires: " + new Date(expires).toISOString(),
      "Request: " + nonce,
    ].join("\n");
    challenges.set(nonce, { wallet, scope, expires, message });
    return { nonce, message };
  }

  async function verifySignature(scope, input) {
    const wallet = validWallet(input.wallet);
    requireTeam(
      typeof input.nonce === "string" && typeof input.signature === "string",
      "Sign the wallet request to continue.",
    );
    const item = challenges.get(input.nonce);
    challenges.delete(input.nonce);
    requireTeam(
      item &&
        item.expires > clock() &&
        item.scope === scope &&
        isAddressEqual(item.wallet, wallet),
      "Wallet sign-in expired. Try again.",
      401,
    );
    const signer = await recoverMessageAddress({
      message: item.message,
      signature: input.signature,
    }).catch(() => null);
    requireTeam(
      signer && isAddressEqual(signer, wallet),
      "Wallet signature could not be verified.",
      401,
    );
    const expires = clock() + SESSION_TTL_MS;
    const encoded = Buffer.from(
      JSON.stringify({ wallet, scope, exp: expires }),
    ).toString("base64url");
    const token = TOKEN_PREFIX + encoded + "." + signPayload(key, encoded);
    return { token, expires };
  }

  function verifyToken(token, walletInput, expectedScope) {
    try {
      const wallet = validWallet(walletInput);
      if (typeof token !== "string" || !token.startsWith(TOKEN_PREFIX))
        throw Error();
      const rest = token.slice(TOKEN_PREFIX.length);
      const dot = rest.indexOf(".");
      if (dot <= 0) throw Error();
      const encoded = rest.slice(0, dot);
      const mac = rest.slice(dot + 1);
      const expected = Buffer.from(signPayload(key, encoded));
      const supplied = Buffer.from(mac);
      if (
        expected.length !== supplied.length ||
        !timingSafeEqual(expected, supplied)
      )
        throw Error();
      const payload = JSON.parse(
        Buffer.from(encoded, "base64url").toString("utf8"),
      );
      if (
        !payload ||
        typeof payload.exp !== "number" ||
        payload.exp <= clock() ||
        payload.scope !== expectedScope ||
        typeof payload.wallet !== "string" ||
        !isAddress(payload.wallet) ||
        !isAddressEqual(payload.wallet, wallet)
      )
        throw Error();
      return {
        id: "wallet:" + wallet.toLowerCase(),
        wallet,
        emails: [],
        walletAuth: true,
      };
    } catch {
      throw new TeamError("Wallet session expired. Sign in again to continue.", 401);
    }
  }

  function isWalletToken(token) {
    return typeof token === "string" && token.startsWith(TOKEN_PREFIX);
  }

  return { challenge, verifySignature, verifyToken, isWalletToken };
}

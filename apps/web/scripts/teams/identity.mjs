import { createRemoteJWKSet, jwtVerify } from "jose";
import { getAddress, isAddress, zeroAddress } from "viem";

export class TeamError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function requireTeam(
  valid,
  message = "This invitation is unavailable or has expired. Ask for a new invitation.",
  status = 400,
) {
  if (!valid) throw new TeamError(message, status);
}
export function emailAddress(input) {
  requireTeam(
    typeof input === "string" &&
      input.length <= 254 &&
      /^[a-z0-9._+-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(input.trim()),
    "Enter a valid email address.",
  );
  return input.trim().toLowerCase();
}

export function privyVerifier(
  appId,
  keys = createRemoteJWKSet(
    new URL(
      "https://auth.privy.io/api/v1/apps/" +
        encodeURIComponent(appId) +
        "/jwks.json",
    ),
  ),
) {
  return async (token, wallet) => {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: "privy.io",
        audience: appId,
        algorithms: ["ES256"],
        requiredClaims: ["iat", "exp", "sub", "linked_accounts"],
      });
      const accounts =
        typeof payload.linked_accounts === "string"
          ? JSON.parse(payload.linked_accounts)
          : payload.linked_accounts;
      if (
        !payload.sub.startsWith("did:privy:") ||
        !Array.isArray(accounts) ||
        !isAddress(wallet) ||
        wallet === zeroAddress
      )
        throw Error();
      const address = getAddress(wallet);
      const linked = accounts.some(
        (a) =>
          a.type === "wallet" &&
          a.chain_type === "ethereum" &&
          ["privy", "privy-v2"].includes(a.wallet_client_type) &&
          getAddress(a.address) === address,
      );
      if (!linked) throw Error();
      const emails = accounts
        .filter((a) => a.type === "email" || a.type === "google_oauth")
        .map((a) => emailAddress(a.type === "email" ? a.address : a.email));
      if (!emails.length) throw Error();
      return { id: payload.sub, wallet: address, emails };
    } catch {
      throw new TeamError(
        "Sign in again with the invited email and connect your Privy wallet. Check that identity tokens are enabled.",
        401,
      );
    }
  };
}

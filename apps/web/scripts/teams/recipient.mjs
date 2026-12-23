import { getAddress, zeroAddress } from "viem";
import { requireTeam, TeamError } from "./identity.mjs";

function matches(user, email) {
  return user.linked_accounts.some(
    (a) =>
      (a.type === "email" && a.address.toLowerCase() === email) ||
      (a.type === "google_oauth" && a.email?.toLowerCase() === email),
  );
}

function destination(user, email) {
  const wallets = user.linked_accounts.filter(
    (a) =>
      a.type === "wallet" &&
      a.chain_type === "ethereum" &&
      ["privy", "privy-v2"].includes(a.wallet_client_type ?? a.wallet_client),
  );
  const [w] = wallets;
  requireTeam(
    user.id?.startsWith("did:privy:") &&
      matches(user, email) &&
      wallets.length === 1 &&
      !w.delegated &&
      !w.imported &&
      !w.additional_signers?.length &&
      w.user_can_sign !== false &&
      !w.wallet_index &&
      getAddress(w.address) !== zeroAddress,
    "We couldn’t confirm a single personal Privy wallet. Request wallet confirmation first.",
  );
  return { id: user.id, wallet: getAddress(w.address) };
}

// Include Google-only users. Stop on incomplete pages or a repeating cursor.
async function lookup(call, email) {
  let cursor, found;
  const seen = new Set();
  while (!seen.has(cursor)) {
    seen.add(cursor);
    const result = await call(
      cursor ? "?cursor=" + encodeURIComponent(cursor) : "",
    );
    for (const user of result.data) {
      if (!matches(user, email)) continue;
      requireTeam(
        !found,
        "Multiple accounts match. Request wallet confirmation first.",
      );
      found = user;
    }
    cursor = result.next_cursor;
    if (!cursor) return found;
  }
  throw new TeamError(
    "Too many accounts to check safely. Request wallet confirmation first.",
  );
}

export function privyRecipient(appId, secret, request = fetch) {
  const authorization =
    "Basic " + Buffer.from(appId + ":" + secret).toString("base64");
  return async (email) => {
    const signal = AbortSignal.timeout(12000);
    async function call(query, body) {
      const response = await request(
        "https://auth.privy.io/api/v1/users" + query,
        {
          method: body ? "POST" : "GET",
          redirect: "error",
          signal,
          headers: {
            "privy-app-id": appId,
            authorization,
            "Content-Type": "application/json",
          },
          body: body && JSON.stringify(body),
        },
      );
      if (!response.ok) throw Error();
      return response.json();
    }
    try {
      const existing = await lookup(call, email);
      const user =
        existing ??
        (await call("", {
          linked_accounts: [{ type: "email", address: email }],
          wallets: [{ chain_type: "ethereum" }],
        }));
      return destination(user, email);
    } catch (error) {
      if (error instanceof TeamError) throw error;
      throw new TeamError(
        "Privy couldn’t confirm the receiving wallet. No payment was requested. Check the app settings before trying again.",
        503,
      );
    }
  };
}

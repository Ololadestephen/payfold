import { amount, display } from "../../amounts";
import { toHex, type Address, type Hex } from "viem";
import type { Account } from "../../account";

type TeamAccount = Pick<Account, "address" | "team">;
type BrowserAccount = Extract<Account, { local: false }>;
const WALLET_TOKEN_BUFFER_MS = 60_000;
const WALLET_DECLINED_CODE = 4001;

function walletTokenKey(scope: Hex, wallet: Address) {
  return "payfold:wallet-team:" + scope + ":" + wallet.toLowerCase();
}

function readCachedWalletToken(scope: Hex, wallet: Address): string | undefined {
  try {
    const raw = sessionStorage.getItem(walletTokenKey(scope, wallet));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { token?: unknown; expires?: unknown };
    if (
      typeof parsed.token === "string" &&
      parsed.token.startsWith("pfw1.") &&
      typeof parsed.expires === "number" &&
      parsed.expires > Date.now() + WALLET_TOKEN_BUFFER_MS
    )
      return parsed.token;
    sessionStorage.removeItem(walletTokenKey(scope, wallet));
  } catch {
    // Ignore unreadable or restricted session storage.
  }
  return undefined;
}

function clearCachedWalletToken(scope: Hex, wallet: Address) {
  try {
    sessionStorage.removeItem(walletTokenKey(scope, wallet));
  } catch {
    // Ignore storage restrictions.
  }
}

export function hasCachedWalletSession(wallet: Address, scope: Hex) {
  return !!readCachedWalletToken(scope, wallet);
}

async function postPublic(body: Record<string, string>) {
  const response = await fetch("/api/team", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new TeamFailure(result.error);
  return result;
}

function validWalletChallenge(
  challenge: { nonce?: string; message?: string },
  wallet: Address,
  scope: Hex,
): challenge is { nonce: string; message: string } {
  if (!challenge.nonce || !challenge.message) return false;
  const lines = challenge.message.split("\n");
  const expected: [number, string][] = [
    [0, "Payfold wallet session"],
    [1, location.origin],
    [2, "Wallet: " + wallet],
    [3, "Sign in to prepare and track email payments."],
    [4, "This message does not approve a token transfer or payment."],
    [5, "Deployment: " + scope],
    [7, "Request: " + challenge.nonce],
  ];
  return (
    lines.length === 8 &&
    expected.every(([index, text]) => lines[index] === text)
  );
}

async function signWalletSession(account: BrowserAccount, scope: Hex) {
  const challenge = (await postPublic({
    action: "walletChallenge",
    scope,
    wallet: account.address,
  })) as { nonce?: string; message?: string };
  if (!validWalletChallenge(challenge, account.address, scope)) {
    throw new TeamFailure("Wallet sign-in challenge could not be verified.");
  }
  let signature: unknown;
  try {
    signature = await account.provider.request({
      method: "personal_sign",
      params: [toHex(challenge.message), account.address],
    });
  } catch (err) {
    const declined =
      err && typeof err === "object" && "code" in err && err.code === WALLET_DECLINED_CODE;
    throw new TeamFailure(
      declined
        ? "Signature canceled. No email payment was prepared."
        : "Wallet signature failed. Try again or pay a wallet address directly.",
    );
  }
  if (typeof signature !== "string")
    throw new TeamFailure("Wallet signature could not be verified.");
  const verified = (await postPublic({
    action: "walletVerify",
    scope,
    wallet: account.address,
    nonce: challenge.nonce,
    signature,
  })) as { token?: string; expires?: number };
  if (
    typeof verified.token !== "string" ||
    !verified.token.startsWith("pfw1.") ||
    typeof verified.expires !== "number"
  )
    throw new TeamFailure("Wallet session could not be verified.");
  try {
    sessionStorage.setItem(
      walletTokenKey(scope, account.address),
      JSON.stringify({ token: verified.token, expires: verified.expires }),
    );
  } catch {
    // Session stays valid for this request even if storage is unavailable.
  }
  return verified.token;
}

export function walletTeamAccount(
  account: BrowserAccount,
  scope: Hex,
): TeamAccount {
  return {
    address: account.address,
    team: {
      async identityToken() {
        return (
          readCachedWalletToken(scope, account.address) ??
          signWalletSession(account, scope)
        );
      },
      async signInvitation() {
        throw new TeamFailure(
          "Sign in with email or Google to send team invitations.",
        );
      },
    },
  };
}
export type Invitation = {
  id: string;
  purpose?: "direct";
  name: string;
  email: string;
  shares: string;
  payer: Address;
  recipient?: Address;
  reference?: Hex;
  expires: number;
  mail: string;
  state: "Accepted" | "Pending" | "Expired" | "Revoked" | "Declined";
};
export type EmailPayment = {
  id: string;
  email: string;
  shares: string;
  nativeGift?: string;
  payer: Address;
  recipient: Address;
  hash: Hex | null;
  mail: string | null;
  created: number;
  recipientSeenAt?: number;
  resendCount?: number;
  resentAt?: number;
};
export type Directory = {
  payments?: EmailPayment[];
  sent: Invitation[];
  received: Invitation[];
  live: boolean;
  testSender?: boolean;
  canInvite: boolean;
};
export type Role = "Member" | "Admin" | "Owner";
export type Workspace = {
  id: string;
  name: string;
  treasury: Address;
  role: Role;
  members: { id: string; wallet: Address; email: string; role: Role }[];
  pending: { id: string; email: string; expires: number; mail?: string }[];
};
export type WorkspaceReview = Pick<Workspace, "name" | "treasury"> & {
  email: string;
  expires: number;
};
export type WorkspaceAction =
  | "workspaceList"
  | "workspaceCreate"
  | "workspaceRename"
  | "workspaceInvite"
  | "workspaceResend"
  | "workspaceRole"
  | "workspaceRemove"
  | "workspaceRevoke"
  | "workspaceAccept"
  | "workspaceDecline";
type Result = Record<
  WorkspaceAction,
  {
    teams: Workspace[];
    id?: string;
    link?: string;
    canEmail?: boolean;
    mail?: string;
  }
> & {
  workspaceReview: WorkspaceReview;
  checkIn: { ok: boolean };
  list: Directory;
  preparePayment: EmailPayment;
  confirmPayment: EmailPayment;
  resendPayment: EmailPayment;
  paymentReceipt: EmailPayment;
  review: Invitation;
  accept: Pick<
    Invitation,
    "purpose" | "payer" | "shares" | "reference" | "recipient"
  >;
  decline: unknown;
  rename: unknown;
  remove: unknown;
  revoke: unknown;
  challenge: { nonce: string; message: string };
  issue: { link?: string; mail: string; invitation: Invitation };
};
export class TeamFailure extends Error {}
async function post<A extends keyof Result>(
  account: TeamAccount,
  scope: Hex,
  action: A,
  fields?: Record<string, string>,
): Promise<Result[A]> {
  const token = await account.team?.identityToken();
  if (!token)
    throw new TeamFailure(
      "Sign in again with email or Google. If this continues, check that Privy identity tokens are enabled.",
    );
  const response = await fetch("/api/team", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify({
      ...fields,
      action,
      scope,
      wallet: account.address,
    }),
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && token.startsWith("pfw1."))
      clearCachedWalletToken(scope, account.address);
    throw new TeamFailure(result.error);
  }
  return result;
}
async function signDraft(
  account: TeamAccount,
  scope: Hex,
  fields: Record<string, string>,
  live: boolean,
): Promise<Result["issue"]> {
  const { message, nonce } = await post(account, scope, "challenge", fields);
  const lines = message.split("\n");
  if (
    !account.team ||
    lines[4] !==
      (live ? "Send one invitation email." : "Create a local preview only.")
  )
    throw new TeamFailure(
      "Delivery settings changed. Refresh before continuing.",
    );
  const shares = display(amount(fields.shares));
  const proposal =
    fields.purpose === "direct"
      ? "Request a wallet for " + shares + " Compute."
      : "Propose " + shares + " Compute to one contributor.";
  if (
    lines.length !== 9 ||
    lines[3] !== proposal ||
    lines[6] !== "Deployment: " + scope ||
    lines[8] !== "Request: " + nonce
  )
    throw new TeamFailure(
      "The invitation no longer matches your draft. Refresh and check the details.",
    );
  let signature: string;
  try {
    signature = await account.team.signInvitation(message);
  } catch {
    throw new TeamFailure(
      "Signature canceled or unavailable. No invitation was sent.",
    );
  }
  try {
    return await post(account, scope, "issue", { nonce, signature });
  } catch (error) {
    if (error instanceof TeamFailure) throw error;
    // A dropped response may follow a successful send. Never replay the signature.
    const { sent } = await post(account, scope, "list");
    const invitation = sent.find((row) => row.id === nonce);
    if (!invitation)
      throw new TeamFailure(
        "We couldn’t confirm this invitation. Refresh the team before sending another.",
      );
    return { invitation, mail: invitation.mail };
  }
}
export function teamApi(account: TeamAccount, scope: Hex) {
  return {
    request: <A extends keyof Result>(
      action: A,
      fields?: Record<string, string>,
    ) => post(account, scope, action, fields),
    invite: (fields: Record<string, string>, live: boolean) =>
      signDraft(account, scope, fields, live),
  };
}
export function draftInvoice(
  { shares, payer, reference, recipient }: Result["accept"],
  deploymentBlockHash: Hex,
) {
  history.replaceState(
    {
      invoiceProposal: {
        shares,
        payer,
        reference,
        recipient,
        deploymentBlockHash,
      },
    },
    "",
    "/#/create",
  );
  window.dispatchEvent(new Event("hashchange"));
}

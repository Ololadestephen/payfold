import { amount, display } from "../../amounts";
import type { Address, Hex } from "viem";
import type { Account } from "../../account";

type TeamAccount = Pick<Account, "address" | "team">;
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
  list: Directory;
  preparePayment: EmailPayment;
  confirmPayment: EmailPayment;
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
  if (!response.ok) throw new TeamFailure(result.error);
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

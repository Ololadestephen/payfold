import type { Address, Hex } from "viem";
import type { Account } from "../../account";

export type Invitation = {
  id: string;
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
export type Directory = {
  sent: Invitation[];
  received: Invitation[];
  live: boolean;
  canInvite: boolean;
};
type Result = {
  list: Directory;
  review: Invitation;
  accept: Pick<Invitation, "payer" | "shares" | "reference" | "recipient">;
  decline: unknown;
  rename: unknown;
  remove: unknown;
  revoke: unknown;
  challenge: { nonce: string; message: string };
  issue: { link?: string; mail: string };
};
export class TeamFailure extends Error {}
async function post<A extends keyof Result>(
  account: Account,
  scope: Hex,
  action: A,
  fields: Record<string, string> = {},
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
export function teamApi(account: Account, scope: Hex) {
  function request<A extends keyof Result>(
    action: A,
    fields?: Record<string, string>,
  ) {
    return post(account, scope, action, fields);
  }
  async function invite(fields: Record<string, string>, live: boolean) {
    const { message, nonce } = await request("challenge", fields);
    if (
      !account.team ||
      !message
        .split("\n")
        .includes(
          live ? "Send one invitation email." : "Create a local preview only.",
        )
    )
      throw new TeamFailure(
        "Delivery settings changed. Refresh before continuing.",
      );
    const signature = await account.team.signInvitation(message).catch(() => {
      throw new TeamFailure(
        "Signature canceled or unavailable. No invitation was sent.",
      );
    });
    return request("issue", { nonce, signature });
  }
  return { request, invite };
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

import { PriceSource, UsdEstimate } from "../MarketPrice";
import { amount } from "../amounts";
import { useState, type FormEvent } from "react";
import { validProposal, type Proposal } from "./proposal";
import { loadConfig } from "../network/local";

import endpoints from "./local-endpoints.json";

const localInvitationApi = `http://${endpoints.mailboxHost}:${endpoints.mailboxPort}${endpoints.invitationPath}`;

type Decision = "accept" | "decline";
type Action = "review" | Decision;

async function requestInvitation(token: string, otp: string, action: Action) {
  if (location.origin !== endpoints.appOrigin)
    throw Error("Use the local Payfold preview to open test invitations.");
  const response = await fetch(localInvitationApi, {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, otp, action }),
  });
  if (!response.ok)
    throw Error("The code or invitation is invalid, expired, or already used.");
  return response.json() as Promise<unknown>;
}

async function activeProposal(
  token: string,
  otp: string,
  action: Exclude<Action, "decline">,
  reviewed?: Proposal,
) {
  const { deploymentBlockHash } = await loadConfig();
  if (reviewed && reviewed.deploymentBlockHash !== deploymentBlockHash)
    throw Error("This invitation belongs to a previous fork.");
  const result = await requestInvitation(token, otp, action);
  if (!validProposal(result)) throw Error("The invitation is unavailable.");
  if (result.deploymentBlockHash !== deploymentBlockHash)
    throw Error("This invitation belongs to a previous fork.");
  return result;
}

function openEditor({ shares, payer, deploymentBlockHash }: Proposal) {
  history.replaceState(
    { invoiceProposal: { shares, payer, deploymentBlockHash } },
    "",
    "/#/create",
  );
  window.dispatchEvent(new Event("hashchange"));
}

function ProposalTerms({ proposal }: { proposal: Proposal }) {
  return (
    <>
      <h2>Review proposed payment</h2>
      <dl className="connection">
        <dt>Test email</dt>
        <dd>{proposal.email}</dd>
        <dt>Amount</dt>
        <dd>
          <UsdEstimate shares={amount(proposal.shares)} />
          {proposal.shares} Compute
          <PriceSource />
        </dd>
        <dt>Local test payer</dt>
        <dd>{proposal.payer}</dd>
      </dl>
      <p>
        Accept to open the invoice editor. Choose shares or underlying assets
        before reviewing and signing with your wallet.
      </p>
    </>
  );
}

export function Invitation({ token }: { token: string }) {
  const [otp, setOtp] = useState("");
  const [proposal, setProposal] = useState<Proposal>();
  const [pending, setPending] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [message, setMessage] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const action = submitter?.getAttribute("value") ?? "review";
    setPending(true);
    setMessage("");
    void finish(action, form)
      .catch((error: unknown) => {
        setMessage(
          error instanceof Error && !(error instanceof TypeError)
            ? error.message
            : "The local mailbox is unavailable. Check the invitation process.",
        );
      })
      .finally(() => setPending(false));
  }

  async function finish(action: string, form: HTMLFormElement) {
    if (action === "decline") {
      await requestInvitation(token, otp, action);
      setDeclined(true);
      return;
    }
    if (action === "accept" && proposal) {
      const accepted = await activeProposal(token, otp, action, proposal);
      if (form.isConnected) openEditor(accepted);
      return;
    }
    setProposal(await activeProposal(token, otp, "review"));
  }

  return (
    <article className="reading">
      <h1>
        Contributor <em>invitation</em>
      </h1>
      <p>Test mailbox on the local Elysium fork</p>
      {declined ? (
        <p role="status">Invitation declined.</p>
      ) : (
        <form className="lookup" onSubmit={submit}>
          {proposal ? (
            <>
              <ProposalTerms proposal={proposal} />
              <div className="teamActions">
                <button className="action" value="accept" disabled={pending}>
                  Accept and open editor
                </button>
                <button className="textLink" value="decline" disabled={pending}>
                  Decline
                </button>
              </div>
            </>
          ) : (
            <>
              <label htmlFor="invitation-code">Mailbox verification code</label>
              <input
                id="invitation-code"
                value={otp}
                onChange={(event) => setOtp(event.target.value)}
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{8}"
                maxLength={8}
                required
              />
              <button className="action" disabled={pending}>
                Review invitation
              </button>
            </>
          )}
          {pending && <p role="status">Checking invitation…</p>}
          {message && <p role="alert">{message}</p>}
        </form>
      )}
    </article>
  );
}

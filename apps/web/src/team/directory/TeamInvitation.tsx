import { JoinTeam } from "./JoinTeam";
import { useEffect, useRef, useState } from "react";
import { MailOpen } from "lucide-react";
import type { Account } from "../../account";
import type { Config } from "../../network/local";
import type { LoginMethod } from "../../auth/access";
import { SignInMethods } from "../../auth/methods";
import { draftInvoice, teamApi, TeamFailure, type Invitation } from "./api";
import { ReceivedPayment } from "./ReceivedPayment";
import { dismissInvite } from "./link";
import "./directory.css";

type Props = {
  token: string;
  config: Config;
  account?: Account;
  signIn?: (method: LoginMethod) => void;
  disabled: boolean;
  manage: () => void;
};

function Review({
  token,
  config,
  account,
  manage,
}: Props & { account: Account }) {
  const scope = config.deploymentBlockHash;
  const [review, setReview] = useState<Invitation>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    let current = true;
    setError("");
    teamApi(account, scope)
      .request("review", { token })
      .then(
        (row) => {
          if (current) setReview(row);
        },
        (reason: unknown) => {
          if (current)
            setError(
              reason instanceof TeamFailure
                ? reason.message
                : "We couldn’t open this invitation. Check that you signed in with the email that received it. The link may have expired or already been used.",
            );
        },
      );
    return () => {
      current = false;
      active.current = false;
    };
  }, [account, scope, token, retry]);
  async function decide(action: "accept" | "decline") {
    setBusy(true);
    const { request } = teamApi(account, scope);
    try {
      if (action === "decline") {
        await request("decline", { token });
        if (active.current) dismissInvite();
      } else {
        const proposal = await request("accept", { token });
        if (active.current) {
          dismissInvite();
          if (proposal.purpose === "direct") {
            history.replaceState(null, "", "/#/portfolio/" + account.address);
            window.dispatchEvent(new Event("hashchange"));
          } else draftInvoice(proposal, scope);
        }
      }
    } catch {
      setError(
        "We couldn’t confirm your response. Check your team records before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error ? (
        <>
          <p role="alert">{error}</p>
          {!review && (
            <>
              <button className="primary" onClick={manage}>
                Manage sign-in
              </button>
              <button
                className="outline"
                onClick={() => setRetry((n) => n + 1)}
              >
                Try again
              </button>
            </>
          )}
        </>
      ) : review ? (
        <>
          <h2>{review.shares} Compute</h2>
          <p>Invited email · {review.email}</p>
          <p>Treasury · {review.payer}</p>
          <p>Receiving wallet · {account.address}</p>
          <p>
            Respond by {new Date(review.expires).toLocaleString()}.{" "}
            {review.purpose === "direct"
              ? "Confirming shares this address with the sender. They must still sign the payment. Once received, you can keep your Compute or convert it to USDC in Portfolio."
              : "Accepting shares your receiving address with the treasury and opens a seven-day invoice draft. You choose delivery and sign separately."}
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => decide("accept")}
          >
            {review.purpose === "direct"
              ? "Confirm receiving wallet"
              : "Accept and draft invoice"}
          </button>
          <button
            className="outline"
            disabled={busy}
            onClick={() => decide("decline")}
          >
            Decline
          </button>
        </>
      ) : (
        <p role="status">Checking your invitation…</p>
      )}
      <button className="textLink" disabled={busy} onClick={dismissInvite}>
        Close invitation
      </button>
    </>
  );
}
export function TeamInvitation(props: Props) {
  const { account, signIn, disabled, token } = props;
  const paid = token.startsWith("0x");
  return (
    <article className="teamInvite">
      <MailOpen aria-hidden size={32} />
      <h1>{paid ? "Your Compute payment" : "Team invitation"}</h1>
      {account?.team ? (
        token.startsWith("team-") ? (
          <JoinTeam
            key={account.address + token}
            {...props}
            account={account}
          />
        ) : paid ? (
          <ReceivedPayment
            key={account.address + token}
            account={account}
            config={props.config}
            hash={token}
            manage={props.manage}
          />
        ) : (
          <Review key={account.address + token} {...props} account={account} />
        )
      ) : (
        <>
          {token.startsWith("team-") ? (
            <p>
              Sign in with your invited email to review your team membership.
            </p>
          ) : paid ? (
            <p>
              Sign in with the email that received this payment to open your
              wallet. No signature is needed to receive Compute.
            </p>
          ) : (
            <p>
              Sign in with the email address that received this invitation to
              review the proposed Compute amount and choose whether to accept.
            </p>
          )}
          {signIn ? (
            <SignInMethods
              signIn={signIn}
              disabled={disabled}
              payment={paid}
              invitation
            />
          ) : (
            <p role="alert">
              Email sign-in isn’t configured. Contact the team that invited you.
            </p>
          )}
          <button className="textLink" onClick={dismissInvite}>
            {paid ? "Close payment" : "Close invitation"}
          </button>
        </>
      )}
    </article>
  );
}

import { useEffect, useMemo, useState } from "react";
import type { Account } from "../../account";
import type { Config } from "../../network/local";
import { teamApi, TeamFailure, type WorkspaceReview } from "./api";
import { dismissInvite } from "./link";

export function JoinTeam({
  account,
  config,
  token,
  manage,
}: {
  account: Account;
  config: Config;
  token: string;
  manage: () => void;
}) {
  const { request } = useMemo(
    () => teamApi(account, config.deploymentBlockHash),
    [account, config.deploymentBlockHash],
  );
  const [review, setReview] = useState<WorkspaceReview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [joined, setJoined] = useState(false);
  useEffect(() => {
    let current = true;
    request("workspaceReview", { token }).then(
      (r) => {
        if (current) setReview(r);
      },
      () => {
        if (current)
          setError(
            "Use the invited email. This link may have expired, been revoked or already been used.",
          );
      },
    );
    return () => {
      current = false;
    };
  }, [request, token]);
  async function decide(accept: boolean) {
    setBusy(true);
    try {
      await request(accept ? "workspaceAccept" : "workspaceDecline", { token });
      if (accept) setJoined(true);
      else dismissInvite();
    } catch (e) {
      setError(
        e instanceof TeamFailure
          ? e.message
          : "We couldn’t confirm your response. Check My teams before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (joined)
    return (
      <>
        <p role="status">You joined {review?.name}.</p>
        <button className="primary" onClick={dismissInvite}>
          Go to Team
        </button>
      </>
    );
  return (
    <>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button className="outline" onClick={manage}>
            Manage sign-in
          </button>
        </>
      ) : review ? (
        <>
          <h2>{review.name}</h2>
          <p>Treasury · {review.treasury}</p>
          <p>
            Joining shares your email ({review.email}) and receiving wallet (
            {account.address}) with the owner and admins. No payment is
            authorized.
          </p>
          <p>Expires {new Date(review.expires).toLocaleString()}</p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => decide(true)}
          >
            Join team
          </button>
          <button
            className="outline"
            disabled={busy}
            onClick={() => decide(false)}
          >
            Decline
          </button>
        </>
      ) : (
        <p role="status">Checking invitation…</p>
      )}
      <button className="textLink" disabled={busy} onClick={dismissInvite}>
        Close invitation
      </button>
    </>
  );
}

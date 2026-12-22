import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Account } from "../../account";
import { usePortfolioWallet } from "../../contributor/portfolio/WalletContext";
import { SANDBOX, type Config } from "../../network/local";
import {
  draftInvoice,
  teamApi,
  TeamFailure,
  type Directory,
  type Invitation,
} from "./api";
import { pendingInvite, subscribeInvite, dismissInvite } from "./link";
import { Member } from "./Member";
import "./directory.css";

function invitationNotice(mail: string, link?: string) {
  switch (mail) {
    case "Preview":
      return link
        ? "Preview ready. Save this private link now. It won’t be shown again."
        : "Preview saved, but the link was lost. Revoke this preview to create another.";
    case "Submitted":
      return "Invitation sent to Resend. Delivery hasn’t been confirmed.";
    case "Rejected":
      return "Resend rejected the email. Check the sender settings and revoke the pending link.";
    default:
      return "Invitation saved. Check Resend before sending another email.";
  }
}
function DirectoryPanel({
  account,
  config,
  token,
}: {
  account: Account;
  config: Config;
  token?: string;
}) {
  const scope = config.deploymentBlockHash;
  const { request, invite } = useMemo(
    () => teamApi(account, scope),
    [account, scope],
  );
  const [list, setList] = useState<Directory>();
  const [review, setReview] = useState<Invitation>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState("");
  const active = useRef(false);
  async function refresh() {
    setList(await request("list"));
    if (token) setReview(await request("review", { token }));
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        e instanceof TeamFailure
          ? e.message
          : "We couldn’t confirm the result. Check the team service and refresh before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    active.current = true;
    void run(refresh);
    return () => {
      active.current = false;
    };
  }, [request, token]);
  async function decide(action: "accept" | "decline") {
    if (!token) return;
    if (action === "accept") {
      const proposal = await request("accept", { token });
      if (!active.current) return;
      dismissInvite();
      draftInvoice(proposal, scope);
    } else {
      await request("decline", { token });
      if (active.current) dismissInvite();
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {token && review && (
          <section className="teamTotals">
            <h2>Review your invitation</h2>
            <p>
              {review.email} · {review.shares} Compute
            </p>
            <p>Treasury · {review.payer}</p>
            <p>Receiving wallet · {account.address}</p>
            <p>
              Respond by {new Date(review.expires).toLocaleString()}. Accepting
              shares your wallet with the treasury and opens a seven-day invoice
              draft. You choose delivery and sign separately.
            </p>
            <div className="teamActions">
              <button
                className="primary"
                onClick={() => run(() => decide("accept"))}
              >
                Accept and draft invoice
              </button>
              <button
                className="outline"
                onClick={() => run(() => decide("decline"))}
              >
                Decline
              </button>
            </div>
          </section>
        )}
        {!token && list?.canInvite && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fields = Object.fromEntries(new FormData(form)) as Record<
                string,
                string
              >;
              void run(async () => {
                setMessage("");
                setPreview("");
                const result = await invite(fields, list.live);
                const { invitation, link } = result;
                setList({
                  ...list,
                  sent: [
                    invitation,
                    ...list.sent.filter((row) => row.id !== invitation.id),
                  ],
                });
                setPreview(link ?? "");
                setMessage(invitationNotice(invitation.mail, link));
                form.reset();
              });
            }}
          >
            <p>
              {list.live
                ? "Your signature sends one invitation email."
                : "Preview only · No email will be sent."}{" "}
              Invitations expire in seven days. Signing does not authorize a
              payment.
            </p>
            <label>
              Employee name
              <input name="name" required maxLength={80} />
            </label>
            <label>
              Work email
              <input name="email" type="email" required maxLength={254} />
            </label>
            <label>
              Proposed Compute
              <input
                name="shares"
                inputMode="decimal"
                required
                placeholder="0.01"
              />
            </label>
            <button className="primary">
              {list.live
                ? "Sign and send invitation"
                : "Sign and create preview"}
            </button>
          </form>
        )}
        {message && <p role="status">{message}</p>}
        {preview && (
          <label>
            Private invitation link
            <input
              readOnly
              value={preview}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
        <button className="outline" onClick={() => run(refresh)}>
          {busy ? "Working…" : "Refresh team"}
        </button>
        {list && (
          <ul className="teamRows">
            {list.received.map((row) => (
              <Member key={row.id} {...{ row, config }} />
            ))}
            {list.sent.map((row) => (
              <Member
                key={row.id}
                {...{ row, config }}
                manage={(action, name) =>
                  run(async () => {
                    await request(action, {
                      id: row.id,
                      ...(name === undefined ? {} : { name }),
                    });
                    setMessage("");
                    setPreview("");
                    await refresh();
                  })
                }
              />
            ))}
          </ul>
        )}
        {list && !list.received.length && !list.sent.length && (
          <p>No team records yet. Open your invitation link to join a team.</p>
        )}
      </fieldset>
    </>
  );
}
export function TeamDirectory({ config }: { config: Config }) {
  const { account } = usePortfolioWallet();
  const token = useSyncExternalStore(subscribeInvite, pendingInvite);
  const [expanded, setExpanded] = useState(false);
  if (SANDBOX) return null;
  return (
    <details
      className="directory teamTotals funding"
      open={!!token || expanded}
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>Employees &amp; invitations</summary>
      {token && (
        <button className="textLink" onClick={dismissInvite}>
          Close invitation
        </button>
      )}
      {!account?.team ? (
        <p>
          Connect with {token ? "the invited email" : "email"} or Google using
          the wallet menu to review private invitations.
        </p>
      ) : (
        (expanded || token) && (
          <DirectoryPanel
            key={[config.deploymentBlockHash, account.address, token].join(":")}
            {...{ config, account, token }}
          />
        )
      )}
    </details>
  );
}

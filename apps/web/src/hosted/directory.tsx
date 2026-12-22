import { useEffect, useSyncExternalStore, useState } from "react";
import { type Hex } from "viem";
import {
  teamApi,
  TeamFailure,
  type Directory as Records,
  type Invitation,
} from "../team/directory/api";
import {
  dismissInvite,
  pendingInvite,
  subscribeInvite,
} from "../team/directory/link";

type Props = { account: Parameters<typeof teamApi>[0]; scope: Hex };
export function Directory({ account, scope }: Props) {
  const token = useSyncExternalStore(subscribeInvite, pendingInvite);
  return (
    <Panel
      key={token ?? "list"}
      account={account}
      scope={scope}
      token={token}
    />
  );
}
function Panel({ account, scope, token }: Props & { token?: string }) {
  const api = teamApi(account, scope);
  const [records, setRecords] = useState<Records>();
  const [review, setReview] = useState<Invitation>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await task();
    } catch (e) {
      setError(
        e instanceof TeamFailure
          ? e.message
          : "We couldn’t confirm the result. Refresh before retrying.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    if (token) setReview(await api.request("review", { token }));
    else setRecords(await api.request("list"));
  }
  useEffect(() => {
    void run(refresh);
  }, []);
  async function decide(action: "accept" | "decline") {
    if (!token) return;
    await api.request(action, { token });
    dismissInvite();
  }
  return (
    <section>
      <small>Connected wallet</small>
      <strong>{account.address}</strong>
      {busy && <p role="status">Checking team details…</p>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <fieldset disabled={busy}>
        {token ? (
          <>
            {review && (
              <>
                <h2>{review.shares} Compute proposed</h2>
                <p>From {review.payer}</p>
                <p>
                  Confirming shares your address with the treasury. No funds
                  will move.
                </p>
                <button
                  className="action"
                  onClick={() => run(() => decide("accept"))}
                >
                  Confirm receiving wallet
                </button>
                <button onClick={() => run(() => decide("decline"))}>
                  Decline
                </button>
              </>
            )}
            <button onClick={dismissInvite}>Close invitation</button>
          </>
        ) : (
          <>
            {records?.canInvite && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const fields = Object.fromEntries(
                    new FormData(form),
                  ) as Record<string, string>;
                  void run(async () => {
                    const { invitation } = await api.invite(
                      { ...fields, purpose: "direct", delivery: "email" },
                      true,
                    );
                    setRecords({
                      ...records,
                      sent: [invitation, ...records.sent],
                    });
                    form.reset();
                    setMessage(
                      invitation.mail === "Submitted"
                        ? "Invitation submitted. Delivery is pending."
                        : "Invitation saved. Check email status before sending again.",
                    );
                  });
                }}
              >
                <label>
                  Recipient email
                  <input required name="email" type="email" maxLength={254} />
                </label>
                <label>
                  Proposed Compute
                  <input
                    required
                    name="shares"
                    inputMode="decimal"
                    placeholder="0.01"
                  />
                </label>
                <small>
                  Your signature requests one email asking the recipient to
                  confirm their wallet.
                </small>
                <button className="action">Sign and send invitation</button>
              </form>
            )}
            {records && (
              <>
                <h2>Your team</h2>
                {!records.sent.length && !records.received.length && (
                  <p>
                    No team records yet. Open the link in your invitation email
                    to respond.
                  </p>
                )}
                {[...records.sent, ...records.received].map((row) => (
                  <div className="row" key={row.id}>
                    <strong>
                      {row.shares} Compute · {row.state}
                    </strong>
                    <p>
                      {row.payer === account.address ? row.email : row.payer}
                    </p>
                    {row.recipient && <p>Receiving wallet · {row.recipient}</p>}
                    {row.state === "Pending" && (
                      <>
                        <p>Email · {row.mail}</p>
                        <button
                          onClick={() =>
                            run(async () => {
                              await api.request("revoke", { id: row.id });
                              await refresh();
                            })
                          }
                        >
                          Revoke invitation
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </>
            )}
          </>
        )}
        <button onClick={() => run(refresh)}>Refresh</button>
      </fieldset>
    </section>
  );
}

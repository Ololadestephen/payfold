import { useEffect, useMemo, useState } from "react";
import type { Account } from "../../account";
import { usePortfolioWallet } from "../../contributor/portfolio/WalletContext";
import { SANDBOX, type Config } from "../../network/local";
import { teamApi, TeamFailure, type Directory } from "./api";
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
  direct,
}: {
  account: Account;
  direct: boolean;
  config: Config;
}) {
  const [linkOnly, setLinkOnly] = useState(false);
  const scope = config.deploymentBlockHash;
  const { request, invite } = useMemo(
    () => teamApi(account, scope),
    [account, scope],
  );
  const [list, setList] = useState<Directory>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState("");
  const sendsMail = !!list?.live && !(direct && linkOnly);
  async function refresh() {
    setList(await request("list"));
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
    void run(refresh);
  }, [request]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {list?.canInvite && (
          <form
            key={String(direct)}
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
                const result = await invite(
                  direct
                    ? {
                        ...fields,
                        purpose: "direct",
                        delivery: linkOnly ? "link" : "email",
                      }
                    : fields,
                  sendsMail,
                );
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
              {sendsMail
                ? "Your signature sends one invitation email."
                : "Preview only · No email will be sent."}{" "}
              Invitations expire in seven days. Signing does not authorize a
              payment.
            </p>
            {list.testSender && (
              <p>
                Resend test mode only delivers to the Resend account email. For
                anyone else, use their wallet address or share a private payment
                link on this computer.
              </p>
            )}
            {direct && list.live && (
              <label>
                Delivery
                <select
                  value={linkOnly ? "link" : "email"}
                  onChange={(e) => setLinkOnly(e.target.value === "link")}
                >
                  <option value="email">Send email</option>
                  <option value="link">Private link only</option>
                </select>
              </label>
            )}
            {!direct && (
              <label>
                Employee name
                <input name="name" required maxLength={80} />
              </label>
            )}
            <label>
              {direct ? "Recipient email" : "Work email"}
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
              {sendsMail
                ? direct
                  ? "Sign and request wallet"
                  : "Sign and send invitation"
                : direct
                  ? "Sign and create link"
                  : "Sign and create preview"}
            </button>
          </form>
        )}
        {direct && list && !list.canInvite && (
          <p>
            Connect the configured Privy treasury to request a receiving
            address.
          </p>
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
  const [expanded, setExpanded] = useState(false);
  const [direct, setDirect] = useState(false);
  if (SANDBOX) return null;
  return (
    <>
      {config.lendingOracle && (
        <button
          className="outline"
          aria-expanded={expanded && direct}
          onClick={() => {
            setDirect(true);
            setExpanded(true);
          }}
        >
          Pay by email
        </button>
      )}
      <details
        className="directory teamTotals funding"
        open={expanded}
        onToggle={(e) => setExpanded(e.currentTarget.open)}
      >
        <summary>Employees &amp; invitations</summary>
        {direct && (
          <>
            <p>
              Enter an email to request a personal wallet. No previous Payfold
              account is needed. After the recipient confirms, refresh the team
              and select Pay confirmed wallet to sign the transfer.
            </p>
            <button className="textLink" onClick={() => setDirect(false)}>
              Invite for an invoice instead
            </button>
          </>
        )}
        {!account?.team ? (
          <p>
            Connect with email or Google using the wallet menu to review private
            invitations.
          </p>
        ) : (
          expanded && (
            <DirectoryPanel
              key={[config.deploymentBlockHash, account.address].join(":")}
              {...{ config, account, direct }}
            />
          )
        )}
      </details>
    </>
  );
}

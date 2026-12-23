import { Workspaces } from "./Workspaces";
import { useEffect, useMemo, useState } from "react";
import type { Account } from "../../account";
import { usePortfolioWallet } from "../../contributor/portfolio/WalletContext";
import { SANDBOX, type Config } from "../../network/local";
import { teamApi, TeamFailure, type Directory } from "./api";
import { EmailPayroll } from "./EmailPayroll";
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
  const [requestFirst, setRequestFirst] = useState(false);
  const [delivery, setDelivery] = useState("email");
  const scope = config.deploymentBlockHash;
  const { request, invite } = useMemo(
    () => teamApi(account, scope),
    [account, scope],
  );
  const [list, setList] = useState<Directory>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [{ message, preview }, setNotice] = useState<{
    message?: string;
    preview?: string;
  }>({});
  const sendsMail = !!list?.live && !(direct && delivery === "link");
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
        {direct && list?.payments && (
          <>
            <button
              className="textLink"
              onClick={() => setRequestFirst(!requestFirst)}
            >
              {requestFirst
                ? "Pay immediately instead"
                : "Request wallet confirmation first"}
            </button>
            {!requestFirst && (
              <EmailPayroll
                {...{ config, account, list }}
                payments={list.payments}
                update={(payments) => setList({ ...list, payments })}
              />
            )}
          </>
        )}
        {direct && list && (!list.payments || requestFirst) && (
          <p>
            Once the recipient confirms their wallet, refresh the team and
            choose Pay confirmed wallet.
          </p>
        )}
        {list?.canInvite && (!direct || !list.payments || requestFirst) && (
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
                setNotice({});
                const result = await invite(
                  direct
                    ? {
                        ...fields,
                        purpose: "direct",
                        delivery,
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
                setNotice({
                  preview: link,
                  message: invitationNotice(invitation.mail, link),
                });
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
                  value={delivery}
                  onChange={(e) => setDelivery(e.target.value)}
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
                    setNotice({});
                    await refresh();
                  })
                }
              />
            ))}
          </ul>
        )}
        {list && !direct && !list.received.length && !list.sent.length && (
          <p>No team records yet. Open your invitation link to join a team.</p>
        )}
      </fieldset>
    </>
  );
}
export function TeamDirectory({ config }: { config: Config }) {
  const { account } = usePortfolioWallet();
  const [panel, setPanel] = useState<"closed" | "invite" | "pay">("closed");
  const direct = panel === "pay";
  const expanded = panel !== "closed";
  if (SANDBOX) return null;
  const invitations = (
    <button
      key="invite"
      type="button"
      className="teamToggle"
      aria-expanded={panel === "invite"}
      aria-controls="team-directory"
      onClick={() => setPanel(panel === "invite" ? "closed" : "invite")}
    >
      Employees &amp; invitations
    </button>
  );
  return (
    <>
      {(config.fixedTerm || config.lendingOracle) && (
        <button
          type="button"
          className="teamToggle"
          aria-expanded={direct}
          aria-controls="team-directory"
          onClick={() => setPanel(direct ? "closed" : "pay")}
        >
          Pay by email
        </button>
      )}
      {!direct && invitations}
      <div
        id="team-directory"
        className="directory teamTotals funding"
        hidden={!expanded}
      >
        {expanded &&
          (account?.team ? (
            <DirectoryPanel
              key={[config.deploymentBlockHash, account.address].join(":")}
              {...{ config, account, direct }}
            />
          ) : (
            <p>
              {direct
                ? "Sign in with email or Google to pay by email."
                : "Sign in with email or Google to manage invitations."}
            </p>
          ))}
      </div>
      {direct && invitations}
      <Workspaces
        key={config.deploymentBlockHash + account?.address}
        config={config}
        account={account}
      />
    </>
  );
}

import { Workspaces } from "./Workspaces";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { Account } from "../../account";
import { usePortfolioWallet } from "../../contributor/portfolio/WalletContext";
import { SANDBOX, type Config } from "../../network/local";
import {
  hasCachedWalletSession,
  teamApi,
  TeamFailure,
  walletTeamAccount,
  type Directory,
} from "./api";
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
  walletOnly = false,
}: {
  account: Pick<Account, "address" | "team">;
  direct: boolean;
  config: Config;
  walletOnly?: boolean;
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
            {!walletOnly && list.canInvite && (
              <button
                className="textLink"
                onClick={() => setRequestFirst(!requestFirst)}
              >
                {requestFirst
                  ? "Pay immediately instead"
                  : "Request wallet confirmation first"}
              </button>
            )}
            {(!requestFirst || walletOnly) && (
              <EmailPayroll
                {...{ config, account, list }}
                payments={list.payments}
                update={(payments) => setList({ ...list, payments })}
              />
            )}
          </>
        )}
        {direct && list && !walletOnly && (!list.payments || requestFirst) && (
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
                Email delivery is limited to the Resend account address. For
                anyone else, use a wallet address or share a private payment
                link.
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
        {direct && list && !walletOnly && !list.canInvite && (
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
          {busy ? "Working…" : walletOnly ? "Refresh payments" : "Refresh team"}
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
const sections = ["Members", "Payroll", "Invitations"] as const;
type Section = (typeof sections)[number];

export function TeamDirectory({
  config,
  wallet,
  children,
}: {
  config: Config;
  wallet?: ReactNode;
  children?: ReactNode;
}) {
  const { account } = usePortfolioWallet();
  const [section, setSection] = useState<Section>("Payroll");
  const [visited, setVisited] = useState<Partial<Record<Section, boolean>>>({});
  const [emailPanel, setEmailPanel] = useState({ open: false, unlockedFor: "" });
  const byEmail = emailPanel.open;
  const scope = config.deploymentBlockHash + account?.address;
  const walletOnlyEmail = !!account && !account.local && !account.team;
  const walletSender = useMemo(
    () =>
      walletOnlyEmail
        ? walletTeamAccount(account, config.deploymentBlockHash)
        : undefined,
    [account, walletOnlyEmail, config.deploymentBlockHash],
  );
  if (SANDBOX) return <>{children}</>;
  const walletReady =
    walletOnlyEmail &&
    (emailPanel.unlockedFor === scope ||
      hasCachedWalletSession(account.address, config.deploymentBlockHash));
  function directory(direct: boolean) {
    if (account?.team) {
      return <DirectoryPanel key={scope} {...{ config, account, direct }} />;
    }
    if (direct && walletSender) {
      return walletReady ? (
        <DirectoryPanel
          key={scope + ":wallet"}
          config={config}
          account={walletSender}
          direct
          walletOnly
        />
      ) : (
        <div className="stack">
          <p>
            Privy finds or creates a wallet for any email. Sign one quick
            message with your wallet to prepare and send team email payments.
          </p>
          <div>
            <button
              type="button"
              className="primary"
              onClick={() =>
                setEmailPanel((p) => ({ ...p, unlockedFor: scope }))
              }
            >
              Continue with wallet
            </button>
          </div>
        </div>
      );
    }
    return (
      <p>
        {direct
          ? "Sign in with a browser wallet, email, or Google to pay by email."
          : "Sign in with email or Google to manage invitations."}
      </p>
    );
  }
  return (
    <>
      <div className="teamSections" role="group" aria-label="Team sections">
        {sections.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={section === name}
            onClick={() => {
              setSection(name);
              setVisited({ ...visited, [name]: true });
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <div hidden={section !== "Members"}>
        <button
          type="button"
          className="primary"
          onClick={() => setSection("Payroll")}
        >
          Pay team
        </button>
        {visited.Members && <Workspaces config={config} account={account} />}
      </div>
      <div hidden={section !== "Payroll"}>
        {(config.fixedTerm || config.lendingOracle) && (
          <div className="teamTools">
            <button
              type="button"
              className="teamToggle"
              aria-expanded={byEmail}
              aria-controls="team-directory"
              onClick={() =>
                setEmailPanel((p) => ({ ...p, open: !p.open }))
              }
            >
              Pay by email
            </button>
            <div
              id="team-directory"
              className="directory teamTotals funding"
              hidden={!byEmail}
            >
              {byEmail && directory(true)}
            </div>
            {wallet}
          </div>
        )}
        {children}
      </div>
      <div
        hidden={section !== "Invitations"}
        className="directory teamTotals funding"
      >
        {visited.Invitations && directory(false)}
      </div>
    </>
  );
}

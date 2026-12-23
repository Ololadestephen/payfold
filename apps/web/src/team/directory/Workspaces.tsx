import { useEffect, useMemo, useState } from "react";
import type { Account } from "../../account";
import type { Config } from "../../network/local";
import { TransferForm } from "../../payroll/TransferForm";
import {
  teamApi,
  TeamFailure,
  type Workspace,
  type WorkspaceAction,
} from "./api";

type Props = { account: Account; config: Config };
type Update = (
  action: WorkspaceAction,
  fields?: Record<string, string>,
) => Promise<boolean>;
function TeamForm({
  action,
  update,
  canEmail = false,
}: {
  action: "workspaceCreate" | "workspaceRename" | "workspaceInvite";
  update: Update;
  canEmail?: boolean;
}) {
  const invite = action === "workspaceInvite";
  const create = action === "workspaceCreate";
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (
          await update(
            action,
            Object.fromEntries(new FormData(form)) as Record<string, string>,
          )
        )
          form.reset();
      }}
    >
      {invite && canEmail && (
        <input type="hidden" name="delivery" value="email" />
      )}
      <label>
        {invite ? "Member email" : create ? "Team name" : "New team name"}
        <input
          required
          type={invite ? "email" : "text"}
          name={invite ? "email" : "name"}
          maxLength={invite ? 254 : 64}
        />
      </label>
      <button className="primary">
        {invite
          ? canEmail
            ? "Send invitation email"
            : "Create private link"
          : create
            ? "Create team"
            : "Rename team"}
      </button>
    </form>
  );
}
function Roster({
  team,
  config,
  account,
  update,
  canEmail,
}: Props & { team: Workspace; update: Update; canEmail: boolean }) {
  const owner = team.role === "Owner";
  return (
    <>
      <p>
        {team.role} · Treasury {team.treasury}
      </p>
      {owner && (
        <details>
          <summary>Rename team</summary>
          <TeamForm action="workspaceRename" update={update} />
        </details>
      )}
      {team.role !== "Member" && (
        <>
          <h3>Invite a member</h3>
          <p>
            {canEmail
              ? "We’ll email a private link that expires in seven days. Sign in with the invited email."
              : "Share the link yourself. Only the invited email can join within seven days. No email will be sent."}
          </p>
          <TeamForm
            action="workspaceInvite"
            update={update}
            canEmail={canEmail}
          />
          {team.pending.length > 0 && (
            <ul>
              {team.pending.map((p) => (
                <li key={p.id}>
                  {p.email} · {p.mail ?? "Link only"} · Pending until{" "}
                  {new Date(p.expires).toLocaleDateString()}{" "}
                  <button
                    className="textLink"
                    onClick={() => update("workspaceRevoke", { target: p.id })}
                  >
                    Revoke invitation
                  </button>
                  {canEmail && (
                    <details>
                      <summary>
                        {p.mail === "Link only"
                          ? "Send invitation email"
                          : "Send a new invitation"}
                      </summary>
                      <p>
                        This replaces the previous link. Only the new link will
                        work.
                      </p>
                      <button
                        className="outline"
                        onClick={() =>
                          update("workspaceResend", {
                            target: p.id,
                            delivery: "email",
                          })
                        }
                      >
                        Confirm and send
                      </button>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
          <h3>Members</h3>
          {owner && (
            <p>
              Admins can see the directory, invite people and remove members.
              Only you control the treasury. Removing or demoting an admin
              revokes their pending invitations.
            </p>
          )}
        </>
      )}
      <ul className="teamRows">
        {team.members.map((m) => {
          const self = m.wallet === account.address;
          return (
            <li key={m.id}>
              <strong>
                {m.email} · {m.role}
              </strong>
              <p>{m.wallet}</p>
              {owner && !self && (config.fixedTerm || config.lendingOracle) && (
                <details className="paymentOptions">
                  <summary>Pay team member</summary>
                  <p>
                    A direct transfer leaves open invoices unpaid. Check
                    Activity first.
                  </p>
                  <TransferForm
                    config={config}
                    currency="Compute"
                    destination={m.wallet}
                  />
                </details>
              )}
              {owner && !self && (
                <button
                  className="textLink"
                  onClick={() =>
                    update("workspaceRole", {
                      target: m.id,
                      role: m.role === "Admin" ? "Member" : "Admin",
                    })
                  }
                >
                  {m.role === "Admin" ? "Make member" : "Make admin"}
                </button>
              )}
              {m.role !== "Owner" &&
                (self ||
                  owner ||
                  (team.role === "Admin" && m.role === "Member")) && (
                  <details>
                    <summary>{self ? "Leave team" : "Remove member"}</summary>
                    <p>Rejoining requires a new invitation.</p>
                    <button
                      className="outline"
                      onClick={() =>
                        update("workspaceRemove", { target: m.id })
                      }
                    >
                      {self ? "Confirm leave" : "Confirm removal"}
                    </button>
                  </details>
                )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function TeamPicker({ account, config }: Props) {
  const { request } = useMemo(
    () => teamApi(account, config.deploymentBlockHash),
    [account, config.deploymentBlockHash],
  );
  const [teams, setTeams] = useState<Workspace[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [canEmail, setCanEmail] = useState(false);
  const [delivery, setDelivery] = useState("");
  const [link, setLink] = useState("");
  const current = teams.find((t) => t.id === selected) ?? teams[0];
  const update: Update = async (action, fields) => {
    setBusy(true);
    setError("");
    try {
      const result = await request(action, {
        ...(current ? { id: current.id } : {}),
        ...fields,
      });
      setCanEmail(!!result.canEmail);
      setDelivery(
        result.mail === "Submitted"
          ? "Invitation submitted for delivery."
          : result.mail === "Rejected"
            ? "The email was rejected. Share the private link below."
            : result.mail
              ? "We couldn’t confirm delivery. Check the inbox or share the link below."
              : "",
      );
      setTeams(result.teams);
      setSelected(result.id ?? current?.id ?? "");
      setLink(result.link ?? "");
      return true;
    } catch (e) {
      // A failed action can mean access changed in another session.
      setTeams([]);
      setSelected("");
      setLink("");
      setError(
        e instanceof TeamFailure
          ? e.message
          : "We couldn’t confirm your changes. Refresh teams before trying again.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void update("workspaceList");
  }, [request]);
  return (
    <fieldset disabled={busy}>
      {error && <p role="alert">{error}</p>}
      {current && (
        <label>
          Active team
          <select
            value={current.id}
            onChange={(e) => {
              setSelected(e.target.value);
              setLink("");
              setError("");
            }}
          >
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} · {t.role} · {t.treasury.slice(-6)}
              </option>
            ))}
          </select>
        </label>
      )}
      {link && delivery && <p role="status">{delivery}</p>}
      {link && (
        <label>
          Private team link · Save now
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
        </label>
      )}
      {current && (
        <Roster
          key={current.id}
          team={current}
          canEmail={canEmail && current.role === "Owner"}
          {...{ config, account, update }}
        />
      )}
      <details open={!current}>
        <summary>
          {current ? "Create another team" : "Create your first team"}
        </summary>
        <p>
          Your signed-in wallet becomes the team treasury. Teams you own share
          this wallet and its transaction history.
        </p>
        <TeamForm action="workspaceCreate" update={update} />
      </details>
      <button className="outline" onClick={() => update("workspaceList")}>
        {busy ? "Working…" : "Refresh teams"}
      </button>
    </fieldset>
  );
}
export function Workspaces({
  account,
  config,
}: {
  account?: Account;
  config: Config;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="directory teamTotals funding"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>My teams</summary>
      {expanded &&
        (account?.team ? (
          <TeamPicker
            key={config.deploymentBlockHash + account.address}
            {...{ account, config }}
          />
        ) : (
          <p>Sign in with email or Google to create or manage teams.</p>
        ))}
    </details>
  );
}

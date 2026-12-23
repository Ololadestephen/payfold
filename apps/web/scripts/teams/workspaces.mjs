import { randomBytes, randomUUID } from "node:crypto";
import { requireTeam, emailAddress } from "./identity.mjs";

export function workspaceStore({ db, userKey, digest, seal, open, clock }) {
  db.exec(`CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY,scope TEXT NOT NULL,details BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS team_access(team TEXT,identity TEXT,PRIMARY KEY(team,identity));
  CREATE TABLE IF NOT EXISTS workspace_mail(id TEXT PRIMARY KEY, created INTEGER NOT NULL, status TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS by_identity ON team_access(identity);`);
  // This database belongs to one Privy app. Only local membership survives
  // fork resets. Never combine rosters from different legacy deployments.
  function directoryScope(current) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS local_directory(slot INTEGER PRIMARY KEY CHECK(slot=1),scope TEXT NOT NULL)",
    );
    const saved = db
      .prepare("SELECT scope FROM local_directory WHERE slot=1")
      .get();
    if (saved) return saved.scope;
    const prior = db
      .prepare("SELECT DISTINCT scope FROM workspaces LIMIT 2")
      .all();
    const scope = prior.length === 1 ? prior[0].scope : current;
    db.prepare("INSERT INTO local_directory VALUES(1,?)").run(scope);
    return scope;
  }
  function save(team) {
    const { id, scope, members, pending } = team;
    db.prepare("INSERT OR REPLACE INTO workspaces VALUES(?,?,?)").run(
      id,
      scope,
      seal(id, team),
    );
    db.prepare("DELETE FROM team_access WHERE team=?").run(id);
    for (const row of [...members, ...pending])
      db.prepare("INSERT INTO team_access VALUES(?,?)").run(id, row.identity);
  }
  function lookup(scope, identity) {
    return db
      .prepare(
        "SELECT w.* FROM workspaces w JOIN team_access s ON w.id=s.team WHERE s.identity=? AND w.scope=? ORDER BY w.rowid DESC",
      )
      .all(identity, scope)
      .map((row) => {
        const team = open(row);
        team.pending = team.pending.filter((i) => i.expires > clock());
        return team;
      });
  }
  function list(scope, identity) {
    return lookup(scope, identity).map((team) => {
      const me = team.members.find((m) => m.identity === identity);
      return {
        id: team.id,
        name: team.name,
        treasury: team.treasury,
        role: me.role,
        members: team.members
          .filter((m) => me.role !== "Member" || m === me)
          .map(({ id, email, wallet, role }) => ({ id, email, wallet, role })),
        pending:
          me.role === "Member"
            ? []
            : team.pending.map(({ id, email, expires }) => ({
                id,
                email,
                expires,
                mail:
                  db
                    .prepare("SELECT status FROM workspace_mail WHERE id=?")
                    .get(id)?.status ?? "Link only",
              })),
      };
    });
  }
  function respond(scope, user, input) {
    const { action } = input;
    const identity = userKey(user);
    requireTeam(
      typeof input.token === "string" &&
        /^team-[0-9a-f]{64}$/.test(input.token),
    );
    const hash = digest("team", input.token);
    const [team] = lookup(scope, hash);
    const invite = team?.pending.find((i) => i.identity === hash);
    requireTeam(
      invite &&
        user.emails.includes(invite.email) &&
        !team.members.some(
          (m) => m.wallet === user.wallet || m.identity === identity,
        ),
    );
    if (action === "workspaceReview")
      return {
        name: team.name,
        treasury: team.treasury,
        email: invite.email,
        expires: invite.expires,
      };
    team.pending = team.pending.filter((i) => i !== invite);
    if (action === "workspaceAccept")
      team.members.push({
        id: invite.id,
        identity,
        email: invite.email,
        wallet: user.wallet,
        role: "Member",
      });
    save(team);
    return { id: team.id };
  }
  function apply(scope, user, input) {
    const { action } = input;
    if (
      ["workspaceReview", "workspaceAccept", "workspaceDecline"].includes(
        action,
      )
    )
      return respond(scope, user, input);
    const identity = userKey(user);
    const teams = lookup(scope, identity);
    if (action === "workspaceCreate" || action === "workspaceRename") {
      const name = input.name;
      requireTeam(
        typeof name === "string" &&
          name.trim() &&
          name.length <= 64 &&
          !/[\p{Cc}\p{Cf}]/u.test(name),
        "Enter a team name up to 64 characters.",
      );
      const owned = teams.filter((t) => t.treasury === user.wallet);
      requireTeam(
        !owned.some(
          (t) =>
            (action === "workspaceCreate" || t.id !== input.id) &&
            t.name.toLowerCase() === name.trim().toLowerCase(),
        ),
        "Choose another team name.",
      );
      if (action === "workspaceCreate") {
        requireTeam(owned.length < 25, "You can own up to 25 local teams.");
        const id = randomUUID();
        save({
          id,
          scope,
          name: name.trim(),
          treasury: user.wallet,
          members: [
            {
              id: randomUUID(),
              identity,
              email: user.emails[0],
              wallet: user.wallet,
              role: "Owner",
            },
          ],
          pending: [],
        });
        return { id };
      }
    }
    return manage(teams, user, input);
  }
  function manage(teams, user, input) {
    const { action, target } = input;
    const identity = userKey(user);
    const team = teams.find((t) => t.id === input.id);
    const me = team?.members.find((m) => m.identity === identity);
    requireTeam(me, "You no longer have access to this team.", 403);
    const owner = me.role === "Owner";
    const manager = owner || me.role === "Admin";
    const member = team.members.find((m) => m.id === target);
    let token, delivery;
    switch (action) {
      case "workspaceRename":
        requireTeam(owner);
        team.name = input.name.trim();
        break;
      case "workspaceResend":
      case "workspaceInvite": {
        const renew = action === "workspaceResend";
        const previous = renew && team.pending.find((i) => i.id === target);
        if (renew) {
          requireTeam(owner && previous && input.delivery === "email");
          team.pending = team.pending.filter((i) => i !== previous);
        }
        requireTeam(manager);
        const email = previous ? previous.email : emailAddress(input.email);
        requireTeam(
          !user.emails.includes(email) &&
            ![...team.members, ...team.pending].some((m) => m.email === email),
          "This email is already invited or on the team.",
        );
        requireTeam(
          team.members.length + team.pending.length < 100,
          "Local teams support up to 100 people including pending invitations.",
        );
        token = "team-" + randomBytes(32).toString("hex");
        const id = randomUUID();
        const expires = clock() + 7 * 86400000;
        if (input.delivery === "email") {
          requireTeam(owner);
          const recent = db
            .prepare("SELECT count(*) AS n FROM workspace_mail WHERE created>?")
            .get(clock() - 3600000);
          requireTeam(
            recent.n < 30,
            "Too many email invitations. Please try again later.",
            429,
          );
          db.prepare("INSERT INTO workspace_mail VALUES(?,?,?)").run(
            id,
            clock(),
            "Unconfirmed",
          );
          delivery = {
            id,
            email,
            expires,
            workspace: true,
            payer: team.treasury,
          };
        }
        team.pending.push({
          id,
          email,
          identity: digest("team", token),
          issuer: identity,
          expires,
        });
        break;
      }
      case "workspaceRevoke":
        requireTeam(manager && team.pending.some((i) => i.id === target));
        team.pending = team.pending.filter((i) => i.id !== target);
        break;
      case "workspaceRole":
        requireTeam(
          owner &&
            member &&
            member !== me &&
            ["Member", "Admin"].includes(input.role),
        );
        member.role = input.role;
        if (member.role === "Member")
          team.pending = team.pending.filter(
            (i) => i.issuer !== member.identity,
          );
        break;
      case "workspaceRemove":
        requireTeam(
          member &&
            member.role !== "Owner" &&
            (member === me || owner || (manager && member.role === "Member")),
        );
        team.members = team.members.filter((m) => m !== member);
        team.pending = team.pending.filter((i) => i.issuer !== member.identity);
        break;
      default:
        requireTeam(false, "Unknown team action.");
    }
    save(team);
    return { id: team.id, token, delivery };
  }
  function workspace(deployment, user, input, persistent = false) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const scope = persistent ? directoryScope(deployment) : deployment;
      const result =
        input.action === "workspaceList" ? {} : apply(scope, user, input);
      const response =
        input.action === "workspaceReview"
          ? result
          : { ...result, teams: list(scope, userKey(user)) };
      db.exec("COMMIT");
      return response;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  workspace.recordMail = (id, status) =>
    db.prepare("UPDATE workspace_mail SET status=? WHERE id=?").run(status, id);
  return workspace;
}

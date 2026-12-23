import { workspaceStore } from "./workspaces.mjs";
import { paymentStore } from "./payments.mjs";
import { DatabaseSync } from "node:sqlite";
import {
  createHmac,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { requireTeam } from "./identity.mjs";
const day = 86400000;

export function teamStore(path, key, clock = Date.now) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=3000;
 PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS invitations(
 id TEXT PRIMARY KEY, scope TEXT NOT NULL, owner TEXT NOT NULL, contact TEXT NOT NULL,
 member TEXT, token TEXT UNIQUE, created INTEGER NOT NULL, expires INTEGER NOT NULL,
 state TEXT NOT NULL, mail TEXT NOT NULL, details BLOB NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS pending_contact ON invitations(scope,owner,contact) WHERE state='Pending';
 CREATE INDEX IF NOT EXISTS by_owner ON invitations(owner,scope);
 CREATE INDEX IF NOT EXISTS by_member ON invitations(member,scope);
 CREATE TABLE IF NOT EXISTS sends(owner TEXT, sent INTEGER);
 `);
  const digest = (type, value) =>
    createHmac("sha256", key)
      .update(type + "|" + value)
      .digest("hex");
  const userKey = (user) => digest("user", user.id + "|" + user.wallet);
  function seal(id, data) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(id));
    const body = Buffer.concat([
      cipher.update(JSON.stringify(data)),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }
  function open(row) {
    const bytes = Buffer.from(row.details);
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      bytes.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(row.id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(28)),
        decipher.final(),
      ]).toString(),
    );
  }
  function view(row) {
    return {
      id: row.id,
      state: row.state,
      mail: row.mail,
      expires: row.expires,
      created: row.created,
      ...open(row),
    };
  }
  function expire() {
    const now = clock();
    db.prepare(
      "UPDATE invitations SET state='Expired',token=NULL WHERE state='Pending' AND expires<=?",
    ).run(now);
    db.prepare(
      "DELETE FROM invitations WHERE created<? AND state!='Accepted'",
    ).run(now - 90 * day);
    db.prepare("DELETE FROM sends WHERE sent<?").run(now - day);
  }
  function reserve(scope, user, draft, id = randomUUID()) {
    expire();
    const owner = userKey(user),
      contact = digest("email", draft.email),
      token = randomBytes(32).toString("hex");
    const now = clock(),
      expires = now + 7 * day;
    db.exec("BEGIN IMMEDIATE");
    try {
      const { total } = db
        .prepare("SELECT count(*) total FROM sends WHERE owner=?")
        .get(owner);
      requireTeam(total < 25, "Daily invitation limit reached.", 429);
      requireTeam(
        !db
          .prepare(
            "SELECT 1 FROM invitations WHERE scope=? AND owner=? AND contact=? AND state='Pending'",
          )
          .get(scope, owner, contact),
        "There’s already a pending invitation for this email.",
        409,
      );
      db.prepare("INSERT INTO sends VALUES(?,?)").run(owner, now);
      db.prepare(
        "INSERT INTO invitations VALUES(?,?,?,?,NULL,?,?,?,'Pending','Preparing',?)",
      ).run(
        id,
        scope,
        owner,
        contact,
        digest("invite", token),
        now,
        expires,
        seal(id, { ...draft, payer: user.wallet }),
      );
      db.exec("COMMIT");
      return { id, token, expires };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function delivery(id, mail) {
    const row = db
      .prepare("UPDATE invitations SET mail=? WHERE id=? RETURNING *")
      .get(mail, id);
    requireTeam(row, "This invitation has been removed.");
    return view(row);
  }
  function list(scope, user) {
    expire();
    const key = userKey(user);
    const rows = db
      .prepare(
        "SELECT * FROM invitations WHERE scope=? AND (owner=? OR member=?) ORDER BY created DESC",
      )
      .all(scope, key, key);
    return {
      sent: rows.filter((r) => r.owner === key).map(view),
      received: rows.filter((r) => r.member === key).map(view),
    };
  }
  function respond(scope, user, token, action) {
    expire();
    requireTeam(typeof token === "string" && /^[a-f0-9]{64}$/.test(token));
    const row = db
      .prepare("SELECT * FROM invitations WHERE token=? AND state='Pending'")
      .get(digest("invite", token));
    requireTeam(
      row &&
        user.emails.some((email) => digest("email", email) === row.contact),
    );
    requireTeam(
      row.scope === scope,
      "This invitation belongs to an earlier test session. Ask the treasury to send a new invitation.",
      409,
    );
    const details = open(row);
    requireTeam(
      details.payer !== user.wallet,
      "Use a different receiving wallet from the treasury.",
    );
    if (action === "review") return view(row);
    requireTeam(action === "accept" || action === "decline");
    const accepted = action === "accept";
    const data = accepted
      ? {
          ...details,
          recipient: user.wallet,
          ...(details.purpose === "direct"
            ? {}
            : { reference: "0x" + randomBytes(32).toString("hex") }),
        }
      : details;
    const result = db
      .prepare(
        "UPDATE invitations SET state=?,member=?,token=NULL,details=? WHERE id=? AND state='Pending' AND expires>?",
      )
      .run(
        accepted ? "Accepted" : "Declined",
        accepted ? userKey(user) : null,
        seal(row.id, data),
        row.id,
        clock(),
      );
    requireTeam(result.changes === 1);
    return accepted ? data : {};
  }
  function manage(scope, user, id, action, name) {
    const owner = userKey(user);
    const row = db
      .prepare("SELECT * FROM invitations WHERE scope=? AND id=? AND owner=?")
      .get(scope, id, owner);
    requireTeam(row);
    if (action === "remove") {
      db.prepare("DELETE FROM invitations WHERE id=? AND owner=?").run(
        id,
        owner,
      );
    } else if (action === "rename") {
      requireTeam(
        row.state === "Accepted" &&
          typeof name === "string" &&
          name.trim().length > 0 &&
          name.length <= 80,
        "Enter a name up to 80 characters.",
      );
      db.prepare("UPDATE invitations SET details=? WHERE id=? AND owner=?").run(
        seal(id, { ...open(row), name: name.trim() }),
        id,
        owner,
      );
    } else {
      requireTeam(
        action === "revoke" &&
          db
            .prepare(
              "UPDATE invitations SET token=NULL,state='Revoked' WHERE id=? AND owner=? AND state='Pending'",
            )
            .run(id, owner).changes === 1,
      );
    }
  }
  return {
    workspaceStore: () =>
      workspaceStore({ db, userKey, digest, seal, open, clock }),
    payments: paymentStore({ db, seal, open, userKey, clock }),
    reserve,
    delivery,
    list,
    respond,
    manage,
    close: () => db.close(),
  };
}

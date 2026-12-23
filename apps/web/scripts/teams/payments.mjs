import { randomUUID } from "node:crypto";
import { isHash } from "viem";
import { requireTeam } from "./identity.mjs";

export function paymentStore({ db, seal, open, userKey, clock }) {
  db.exec(`CREATE TABLE IF NOT EXISTS email_payments(
 id TEXT PRIMARY KEY,scope TEXT NOT NULL, owner TEXT NOT NULL, member TEXT NOT NULL,
 created INTEGER NOT NULL, hash TEXT UNIQUE, mail TEXT, details BLOB NOT NULL);
 CREATE INDEX IF NOT EXISTS payments_owner ON email_payments(scope,owner);`);
  function view(row) {
    const { email, recipient, payer, shares } = open(row);
    return {
      email,
      recipient,
      payer,
      shares,
      id: row.id,
      hash: row.hash,
      mail: row.mail,
      created: row.created,
    };
  }
  function limit(user) {
    const now = clock();
    db.prepare("DELETE FROM email_payments WHERE created<?").run(
      now - 90 * 86400000,
    );
    db.prepare("DELETE FROM sends WHERE sent<?").run(now - 86400000);
    const owner = userKey(user);
    requireTeam(
      db.prepare("SELECT count(*) total FROM sends WHERE owner=?").get(owner)
        .total < 25,
      "Daily team limit reached.",
      429,
    );
    db.prepare("INSERT INTO sends(owner,sent) VALUES(?,?)").run(owner, now);
  }
  function prepare(scope, user, recipient, fields, head, mainnet) {
    if (mainnet) {
      const recent = db
        .prepare(
          "SELECT * FROM email_payments WHERE scope=? AND owner=? AND member=? AND created>?",
        )
        .all(scope, userKey(user), userKey(recipient), clock() - 300000);
      requireTeam(
        !recent.some((row) => open(row).shares === fields.shares),
        "A matching payment was prepared recently. Check Activity before preparing another.",
        409,
      );
    }
    const id = randomUUID();
    db.prepare(
      "INSERT INTO email_payments(id,scope,owner,member,created,details) VALUES(?,?,?,?,?,?)",
    ).run(
      id,
      scope,
      userKey(user),
      userKey(recipient),
      clock(),
      seal(id, {
        ...fields,
        head: String(head),
        payer: user.wallet,
        recipient: recipient.wallet,
      }),
    );
    return read(scope, user, id);
  }
  function read(scope, user, id) {
    const row = db
      .prepare(
        "SELECT * FROM email_payments WHERE scope=? AND owner=? AND id=?",
      )
      .get(scope, userKey(user), id);
    requireTeam(row, "Payment unavailable.");
    return view(row);
  }
  function list(scope, user) {
    return db
      .prepare(
        "SELECT * FROM email_payments WHERE scope=? AND owner=? ORDER BY created DESC LIMIT 50",
      )
      .all(scope, userKey(user))
      .map(view);
  }
  function receipt(scope, user, hash) {
    const row = db
      .prepare(
        "SELECT * FROM email_payments WHERE scope=? AND member=? AND hash=?",
      )
      .get(scope, userKey(user), hash);
    requireTeam(
      row && user.emails.includes(open(row).email),
      "Sign in with the email and wallet that received this payment.",
    );
    return view(row);
  }
  async function finish(scope, user, { id, hash }, verify, notify) {
    requireTeam(
      typeof id === "string" && isHash(hash),
      "Enter the transaction hash from Activity.",
    );
    hash = hash.toLowerCase();
    const draft = read(scope, user, id);
    if (draft.hash === hash) return draft;
    requireTeam(!draft.hash, "Payment already recorded.");
    const row = db.prepare("SELECT * FROM email_payments WHERE id=?").get(id);
    await verify(scope, open(row), hash);
    requireTeam(
      db
        .prepare(
          "UPDATE OR IGNORE email_payments SET hash=?,mail='Unconfirmed' WHERE id=? AND hash IS NULL",
        )
        .run(hash, id).changes === 1,
      "Already recorded. Refresh payments.",
    );
    try {
      const mail = await notify({ ...draft, hash });
      db.prepare("UPDATE email_payments SET mail=? WHERE id=?").run(mail, id);
    } catch {
      // Delivery may have succeeded. Never repeat a transfer or automatically resend.
    }
    return read(scope, user, id);
  }
  return { limit, prepare, list, receipt, finish };
}

export function payrollService({
  store,
  mailer,
  origin,
  recipient,
  fork,
  treasury,
  mainnet = false,
}) {
  const payments = store.payments;
  const enabled = (user) =>
    !!recipient && (mainnet || user.wallet === treasury);
  const resolving = new Set();
  async function prepare(scope, user, { email, shares }) {
    requireTeam(
      enabled(user),
      "Only the configured local treasury can prepare payments.",
      403,
    );
    requireTeam(
      !user.emails.includes(email) && !resolving.has(email),
      "Choose another recipient or wait for the current request.",
    );
    resolving.add(email);
    try {
      payments.limit(user);
      const head = await fork.head(scope);
      const member = await recipient(email);
      requireTeam(
        member.id !== user.id && member.wallet !== user.wallet,
        "Choose another recipient.",
      );
      return payments.prepare(
        scope,
        user,
        member,
        { email, shares },
        head,
        mainnet,
      );
    } finally {
      resolving.delete(email);
    }
  }
  async function finish(scope, user, input) {
    requireTeam(
      enabled(user),
      "Only the local treasury can confirm payments.",
      403,
    );
    return payments.finish(scope, user, input, fork.verify, (draft) =>
      mailer.live
        ? mailer.send({ ...draft, link: origin + "/#/paid/" + draft.hash })
        : "Preview",
    );
  }
  return { enabled, prepare, finish };
}

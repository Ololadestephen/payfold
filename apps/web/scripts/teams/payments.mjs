import { randomUUID } from "node:crypto";
import { isHash } from "viem";
import { amount, display } from "../../src/amounts.ts";
import { requireTeam } from "./identity.mjs";

function normalizeGift(input) {
  if (input === undefined || input === null) return "0";
  const text = String(input).trim();
  if (!text || /^0+(?:\.0+)?$/.test(text)) return "0";
  try {
    return display(amount(text, 18), 18);
  } catch {
    requireTeam(false, "Enter a valid optional HYPE gift amount.");
  }
}

export function paymentStore({ db, seal, open, userKey, clock }) {
  db.exec(`CREATE TABLE IF NOT EXISTS email_payments(
 id TEXT PRIMARY KEY,scope TEXT NOT NULL, owner TEXT NOT NULL, member TEXT NOT NULL,
 created INTEGER NOT NULL, hash TEXT UNIQUE, mail TEXT, details BLOB NOT NULL);
 CREATE INDEX IF NOT EXISTS payments_owner ON email_payments(scope,owner);`);
  function view(row) {
    const {
      email,
      recipient,
      payer,
      shares,
      nativeGift,
      recipientSeenAt,
      resendCount,
      resentAt,
    } = open(row);
    return {
      email,
      recipient,
      payer,
      shares,
      nativeGift: nativeGift && nativeGift !== "0" ? nativeGift : undefined,
      id: row.id,
      hash: row.hash,
      mail: row.mail,
      created: row.created,
      ...(recipientSeenAt ? { recipientSeenAt } : {}),
      ...(resendCount ? { resendCount } : {}),
      ...(resentAt ? { resentAt } : {}),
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
    const stored = open(row);
    if (!stored.recipientSeenAt) {
      const updated = seal(row.id, { ...stored, recipientSeenAt: clock() });
      db.prepare("UPDATE email_payments SET details=? WHERE id=?").run(
        updated,
        row.id,
      );
      return view({ ...row, details: updated });
    }
    return view(row);
  }
  function markRecipientSeen(scope, user) {
    if (!user || user.walletAuth || !user.emails?.length) return;
    const rows = db
      .prepare(
        "SELECT id, details FROM email_payments WHERE scope=? AND member=? AND hash IS NOT NULL",
      )
      .all(scope, userKey(user));
    const now = clock();
    for (const row of rows) {
      const stored = open(row);
      if (!stored.recipientSeenAt && user.emails.includes(stored.email)) {
        db.prepare("UPDATE email_payments SET details=? WHERE id=?").run(
          seal(row.id, { ...stored, recipientSeenAt: now }),
          row.id,
        );
      }
    }
  }
  async function finish(scope, user, { id, hash, nativeGift }, verify, notify) {
    requireTeam(
      typeof id === "string" && isHash(hash),
      "Enter the transaction hash from Activity.",
    );
    hash = hash.toLowerCase();
    const draft = read(scope, user, id);
    if (draft.hash === hash) return draft;
    requireTeam(!draft.hash, "Payment already recorded.");
    const row = db.prepare("SELECT * FROM email_payments WHERE id=?").get(id);
    const stored = open(row);
    const hasLockedGift = !!stored.nativeGift && stored.nativeGift !== "0";
    const reviewedGift =
      nativeGift !== undefined
        ? normalizeGift(nativeGift)
        : hasLockedGift
          ? stored.nativeGift
          : undefined;
    if (hasLockedGift && nativeGift !== undefined) {
      requireTeam(
        reviewedGift === stored.nativeGift,
        "Gift amount does not match the prepared payment.",
      );
    }
    const candidate = { ...stored, nativeGift: reviewedGift };
    const proof = await verify(scope, candidate, hash);
    const confirmedGift =
      proof?.nativeGift && proof.nativeGift > 0n
        ? display(proof.nativeGift, 18)
        : "0";
    const updatedDetails = seal(id, {
      ...stored,
      nativeGift: confirmedGift,
      confirmedAt: clock(),
    });
    requireTeam(
      db
        .prepare(
          "UPDATE OR IGNORE email_payments SET hash=?,mail='Unconfirmed',details=? WHERE id=? AND hash IS NULL",
        )
        .run(hash, updatedDetails, id).changes === 1,
      "Already recorded. Refresh payments.",
    );
    try {
      const mail = await notify({
        ...draft,
        hash,
        nativeGift: confirmedGift !== "0" ? confirmedGift : undefined,
      });
      db.prepare("UPDATE email_payments SET mail=? WHERE id=?").run(mail, id);
    } catch {
      // Delivery may have succeeded. Never repeat a transfer or automatically resend.
    }
    return read(scope, user, id);
  }
  async function resend(scope, user, id, notify) {
    requireTeam(typeof id === "string" && id.length > 0, "Payment unavailable.");
    const draft = read(scope, user, id);
    requireTeam(draft.hash, "Verify the payment before sending a notification.");
    const row = db.prepare("SELECT * FROM email_payments WHERE id=?").get(id);
    const stored = open(row);
    const count = stored.resendCount ?? 0;
    requireTeam(
      count < 3,
      "Notification resend limit reached. Share the receipt link privately.",
      429,
    );
    const now = clock();
    const lastSent =
      draft.mail === "Rejected"
        ? (stored.resentAt ?? 0)
        : (stored.resentAt ?? stored.confirmedAt ?? 0);
    requireTeam(
      now - lastSent >= 60_000,
      "Wait a minute before sending another notification.",
      429,
    );
    limit(user);
    const nextCount = count + 1;
    const updatedDetails = seal(id, {
      ...stored,
      resendCount: nextCount,
      resentAt: now,
    });
    db.prepare(
      "UPDATE email_payments SET mail='Unconfirmed',details=? WHERE id=?",
    ).run(updatedDetails, id);
    try {
      const mail = await notify({
        ...draft,
        hash: draft.hash,
        attempt: nextCount,
      });
      db.prepare("UPDATE email_payments SET mail=? WHERE id=?").run(mail, id);
    } catch {
      // Delivery may have succeeded. Never resend automatically.
    }
    return read(scope, user, id);
  }
  function markRecipientActive(scope, recipientWallet) {
    const rows = db
      .prepare(
        "SELECT id, details FROM email_payments WHERE scope=? AND hash IS NOT NULL",
      )
      .all(scope);
    const now = clock();
    for (const row of rows) {
      const stored = open(row);
      if (
        !stored.recipientSeenAt &&
        stored.recipient?.toLowerCase() === recipientWallet.toLowerCase()
      ) {
        db.prepare("UPDATE email_payments SET details=? WHERE id=?").run(
          seal(row.id, { ...stored, recipientSeenAt: now }),
          row.id,
        );
      }
    }
  }
  return {
    limit,
    prepare,
    list,
    receipt,
    markRecipientSeen,
    markRecipientActive,
    finish,
    resend,
  };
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
  const walletPrepares = [];
  async function prepare(scope, user, { email, shares, nativeGift }) {
    requireTeam(
      enabled(user),
      "Only the configured local treasury can prepare payments.",
      403,
    );
    requireTeam(
      !user.emails.includes(email) && !resolving.has(email),
      "Choose another recipient or wait for the current request.",
    );
    const gift = normalizeGift(nativeGift);
    if (user.walletAuth) {
      const now = Date.now();
      while (walletPrepares.length && walletPrepares[0] <= now - 3600000)
        walletPrepares.shift();
      requireTeam(
        walletPrepares.length < 20,
        "Too many browser-wallet email requests right now. Try again shortly.",
        429,
      );
      if (fork.hasCompute) {
        const funded = await fork.hasCompute(user.wallet, amount(shares));
        requireTeam(
          funded,
          "You need at least " +
            shares +
            " Compute in this wallet before preparing an email payment.",
          400,
        );
      }
    }
    resolving.add(email);
    try {
      payments.limit(user);
      const head = await fork.head(scope);
      const member = await recipient(email);
      requireTeam(
        member.id !== user.id && member.wallet !== user.wallet,
        "Choose another recipient.",
      );
      if (user.walletAuth) walletPrepares.push(Date.now());
      return payments.prepare(
        scope,
        user,
        member,
        { email, shares, nativeGift: gift },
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
  async function resend(scope, user, id) {
    requireTeam(
      enabled(user),
      "Only the local treasury can send payment notifications.",
      403,
    );
    requireTeam(
      mailer.live,
      "Email notifications are unavailable in preview mode. Share the receipt link instead.",
    );
    return payments.resend(scope, user, id, (draft) =>
      mailer.send({ ...draft, link: origin + "/#/paid/" + draft.hash }),
    );
  }
  async function list(scope, user) {
    const rows = payments.list(scope, user);
    if (!fork?.hasActivity) return rows;
    const unseenRecipients = [
      ...new Set(
        rows
          .filter((row) => row.hash && !row.recipientSeenAt)
          .map((row) => row.recipient),
      ),
    ];
    if (!unseenRecipients.length) return rows;
    const active = await Promise.all(
      unseenRecipients.map(async (wallet) => [
        wallet,
        await fork.hasActivity(wallet).catch(() => false),
      ]),
    );
    let updated = false;
    for (const [wallet, hasTx] of active) {
      if (hasTx) {
        payments.markRecipientActive(scope, wallet);
        updated = true;
      }
    }
    return updated ? payments.list(scope, user) : rows;
  }
  return { enabled, prepare, finish, resend, list };
}

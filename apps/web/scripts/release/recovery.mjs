import { backup, DatabaseSync } from "node:sqlite";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  hkdfSync,
} from "node:crypto";
import {
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

function validate(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw Error("Database integrity check failed");
    for (const table of ["invitations", "email_payments", "workspaces"])
      db.prepare("SELECT id, details FROM " + table + " LIMIT 0").all();
  } finally {
    db.close();
  }
}

// Keep temporary copies on the destination filesystem. Publish exclusively after validation.
export async function recover(mode, source, target, key, app) {
  if (
    !/^[a-f0-9]{64}$/.test(key ?? "") ||
    !/^[a-zA-Z0-9-]+$/.test(app ?? "") ||
    !["backup", "restore"].includes(mode)
  )
    throw Error(
      "Expected backup or restore, source, new destination and app settings",
    );
  const dir = mkdtempSync(join(dirname(target), ".recovery-"));
  const snapshot = join(dir, "snapshot");
  const archive = join(dir, "archive");
  const secret = hkdfSync(
    "sha256",
    Buffer.from(key, "hex"),
    Buffer.from(app),
    "Payfold team backup v1",
    32,
  );
  try {
    if (mode === "backup") {
      const db = new DatabaseSync(source, { readOnly: true });
      try {
        await backup(db, snapshot);
      } finally {
        db.close();
      }
      validate(snapshot);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      const encrypted = Buffer.concat([
        cipher.update(readFileSync(snapshot)),
        cipher.final(),
      ]);
      writeFileSync(
        archive,
        Buffer.concat([iv, cipher.getAuthTag(), encrypted]),
        { mode: 0o600 },
      );
      linkSync(archive, target);
    } else {
      const data = readFileSync(source);
      const cipher = createDecipheriv(
        "aes-256-gcm",
        secret,
        data.subarray(0, 12),
      );
      cipher.setAuthTag(data.subarray(12, 28));
      writeFileSync(
        snapshot,
        Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]),
        { mode: 0o600 },
      );
      validate(snapshot);
      linkSync(snapshot, target);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  process.umask(0o077);
  const [mode, source, target] = process.argv.slice(2);
  await recover(
    mode,
    source,
    target,
    process.env.PAYFOLD_DATA_KEY,
    process.env.PRIVY_APP_ID,
  );
  console.log("Verified", mode);
}

import { it, expect } from "vitest";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { teamStore } from "../scripts/teams/store.mjs";
import { recover } from "../scripts/release/recovery.mjs";
import { DatabaseSync } from "node:sqlite";
it("recovers a live snapshot only for the original app and key without overwriting data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "payfold-recovery-"));
  const db = join(dir, "db"),
    file = join(dir, "file"),
    out = join(dir, "out"),
    key = randomBytes(32);
  const store = teamStore(db, key);
  try {
    store.workspaceStore();
    const live = new DatabaseSync(db);
    live.exec("INSERT INTO sends VALUES ('example', 123)");
    live.close();
    const hex = key.toString("hex");
    await recover("backup", db, file, hex, "app");
    await expect(recover("restore", file, out, hex, "other")).rejects.toThrow();
    await expect(
      recover("restore", file, out, randomBytes(32).toString("hex"), "app"),
    ).rejects.toThrow();
    expect(existsSync(out)).toBe(false);
    await recover("restore", file, out, hex, "app");
    const restored = new DatabaseSync(out);
    expect(restored.prepare("SELECT owner FROM sends").get().owner).toBe(
      "example",
    );
    restored.close();
    await expect(recover("restore", file, out, hex, "app")).rejects.toThrow(
      /EEXIST/,
    );
    const bytes = readFileSync(file);
    bytes[35] ^= 1;
    writeFileSync(file, bytes);
    await expect(
      recover("restore", file, out + "2", hex, "app"),
    ).rejects.toThrow();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

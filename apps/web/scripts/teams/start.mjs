import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { privyRecipient } from "./recipient.mjs";
import { forkPayments } from "./forkPayment.mjs";
import { node, lendingSession } from "../lending-wallet.mjs";
import { getAddress, isHash } from "viem";
import endpoints from "../../src/contributor/local-endpoints.json" with { type: "json" };
import { privyVerifier, requireTeam } from "./identity.mjs";
import { teamStore } from "./store.mjs";
import { teamServer } from "./http.mjs";
import { teamService } from "./service.mjs";
import { teamMailer } from "./mail.mjs";

process.umask(0o077);
const dir = join(homedir(), ".payfold");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const settings = join(dir, "team.env");
if (!existsSync(settings))
  writeFileSync(
    settings,
    "PAYFOLD_MAIL=preview\nPAYFOLD_FROM=\nPAYFOLD_TREASURY=\nRESEND_API_KEY=\nPRIVY_APP_SECRET=\n",
    { flag: "wx" },
  );
const env = { ...parseEnv(readFileSync(settings, "utf8")), ...process.env };
const id = env.VITE_PRIVY_APP_ID;
requireTeam(
  id && /^[a-z0-9-]+$/i.test(id),
  "Set VITE_PRIVY_APP_ID in apps/web/.env.local first.",
);
const origin = env.PAYFOLD_ORIGIN || endpoints.appOrigin;
requireTeam(
  origin === endpoints.appOrigin ||
    (origin.startsWith("https://") && new URL(origin).origin === origin),
  "Use an exact HTTPS origin or the local test origin.",
);
const mailer = teamMailer(env);
const keyPath = join(dir, "team.key");
const path = join(dir, id + ".sqlite");
if (!existsSync(keyPath) && !existsSync(path))
  writeFileSync(keyPath, randomBytes(32), { flag: "wx" });
const key = readFileSync(keyPath);
requireTeam(key.length === 32, "Restore the original team encryption key.");
const store = teamStore(path, key);
const payroll =
  origin === endpoints.appOrigin && env.PRIVY_APP_SECRET && env.PAYFOLD_TREASURY
    ? {
        treasury: getAddress(env.PAYFOLD_TREASURY),
        recipient: privyRecipient(id, env.PRIVY_APP_SECRET),
        fork: forkPayments(node, lendingSession),
      }
    : undefined;
const server = teamServer({
  origin,
  verify: privyVerifier(id),
  service: teamService({
    store,
    origin,
    mailer,
    payroll,
    persistentTeams: origin === endpoints.appOrigin,
    localTeams: env.PAYFOLD_LOCAL_TEAMS ?? "links",
  }),
  deployment: () => {
    const config = JSON.parse(
      readFileSync(new URL("../../public/local.json", import.meta.url), "utf8"),
    );
    requireTeam(
      isHash(config.deploymentBlockHash),
      "Start a local Payfold session.",
    );
    return config.deploymentBlockHash;
  },
});
server.listen(8552, "127.0.0.1", () =>
  console.log(
    "Payfold team service on loopback 8552 · " +
      (mailer.live ? "Resend enabled" : "preview only"),
  ),
);

import pilot from "../../src/hosted/pilot.json" with { type: "json" };
import { teamStore } from "../teams/store.mjs";
import { privyVerifier, requireTeam } from "../teams/identity.mjs";
import { teamMailer } from "../teams/mail.mjs";
import { hostedServer } from "./server.mjs";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";

process.umask(0o077);
const {
  PAYFOLD_ORIGIN: origin,
  PRIVY_APP_ID: appId,
  PAYFOLD_DATA_KEY: key,
} = process.env;
requireTeam(
  origin === pilot.origin &&
    /^[a-z0-9-]+$/i.test(appId ?? "") &&
    /^[a-f0-9]{64}$/.test(key ?? ""),
  "Check pilot settings.",
);
const dir = process.env.FLY_APP_NAME ? "/data" : resolve("data");
mkdirSync(dir, { recursive: true });
const store = teamStore(
  resolve(dir, appId + ".sqlite"),
  Buffer.from(key, "hex"),
);
const server = hostedServer({
  origin,
  appId,
  store,
  mailer: teamMailer(process.env),
  verify: privyVerifier(appId),
  root: resolve("site"),
});
server.requestTimeout = 20000;
server.listen(8080, process.env.FLY_APP_NAME ? "0.0.0.0" : "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close(() => store.close()));

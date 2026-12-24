import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { teamStore } from "../teams/store.mjs";
import { privyVerifier, requireTeam } from "../teams/identity.mjs";
import { walletAuthenticator } from "../teams/walletAuth.mjs";
import { privyRecipient } from "../teams/recipient.mjs";
import { teamMailer } from "../teams/mail.mjs";
import { hostedServer } from "./server.mjs";
import { mainnetPayments } from "./mainnetPayments.mjs";

process.umask(0o077);
const release = JSON.parse(readFileSync(resolve("release.json"), "utf8"));
const {
  PAYFOLD_ORIGIN: origin,
  PRIVY_APP_ID: appId,
  PRIVY_APP_SECRET: secret,
  PAYFOLD_DATA_KEY: key,
} = process.env;
requireTeam(
  origin === "https://payfold.heclab.xyz" &&
    origin === release.PAYFOLD_ORIGIN &&
    appId === release.PRIVY_APP_ID &&
    /^[a-z0-9-]+$/i.test(appId ?? "") &&
    secret?.trim() &&
    /^[a-f0-9]{64}$/.test(key ?? "") &&
    !/^0+$/.test(key),
  "Check production settings.",
);
const scope = release.PAYFOLD_BLOCK_HASH;
const payroll = {
  fork: mainnetPayments(release),
  recipient: privyRecipient(appId, secret),
};
const mailer = teamMailer(process.env, fetch, true);
requireTeam(mailer.live, "Configure the verified sender.");
const dataKey = Buffer.from(key, "hex");
const store = teamStore(
  resolve("/data", "mainnet-" + appId + ".sqlite"),
  dataKey,
);
const walletAuth = walletAuthenticator({ origin, key: dataKey });
const server = hostedServer({
  origin,
  appId,
  store,
  mailer,
  verify: privyVerifier(appId),
  root: resolve("site"),
  production: { scope, payroll, walletAuth },
});
server.requestTimeout = 20000;
server.listen(8080, process.env.FLY_APP_NAME ? "0.0.0.0" : "127.0.0.1");
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => server.close(() => store.close()));

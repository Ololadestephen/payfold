import { createReadStream, readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { keccak256, toHex } from "viem";
import { teamServer } from "../teams/http.mjs";
import { requireTeam } from "../teams/identity.mjs";
import { teamService } from "../teams/service.mjs";

// Privy's web CSP plus the read endpoints used by the payment app.
function contentSecurityPolicy(production) {
  const frames =
    "https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org";
  const connections = [
    "'self'",
    "https://auth.privy.io",
    "https://*.rpc.privy.systems",
    "https://explorer-api.walletconnect.com",
    "wss://relay.walletconnect.com",
    "wss://relay.walletconnect.org",
    "wss://www.walletlink.org",
  ];
  if (production)
    connections.push(
      "https://api.montramarkets.xyz",
      "https://rpc.elysium.kinetiq.xyz",
      "https://rpc.montramarkets.xyz",
    );
  return [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "child-src " + frames,
    "frame-src " + frames + " https://challenges.cloudflare.com",
    "connect-src " + connections.join(" "),
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join("; ");
}

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
};
const actions = new Set([
  "list",
  "challenge",
  "issue",
  "review",
  "accept",
  "decline",
  "revoke",
  "remove",
]);
export function hostedServer({
  origin,
  appId,
  store,
  mailer,
  verify,
  root,
  production,
}) {
  requireTeam(
    mailer.live && !mailer.testSender,
    "Configure a verified sender.",
  );
  const scope =
    production?.scope ??
    keccak256(toHex("payfold-team-v1|" + origin + "|" + appId));
  const service = teamService({
    store,
    origin,
    mailer,
    mainnet: !!production,
    payroll: production?.payroll,
  });
  const files = new Map([["/", production ? "index.html" : "pilot.html"]]);
  if (production)
    for (const name of ["fold-art.svg", "react-bits-license.txt"])
      files.set("/" + name, name);
  for (const name of readdirSync(join(root, "assets")))
    if (types[extname(name)]) files.set("/assets/" + name, "assets/" + name);
  for (const file of files.values())
    requireTeam(statSync(join(root, file)).isFile());
  let remaining = 120,
    reset = 0;
  const policy = contentSecurityPolicy(production);
  function serve(req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", policy);
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
    if (req.method === "GET" || req.method === "HEAD") {
      const url = req.url.split("?")[0];
      if (url === "/healthz") {
        res.end(req.method === "HEAD" ? undefined : "ok");
        return true;
      }
      if (!production && url === "/pilot.json") {
        res.end(
          req.method === "HEAD"
            ? undefined
            : JSON.stringify({ appId, scope, origin }),
        );
        return true;
      }
      const file = files.get(url);
      if (!file) {
        res.writeHead(404).end();
        return true;
      }
      res.setHeader("Content-Type", types[extname(file)]);
      if (url.startsWith("/assets/"))
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      if (req.method === "HEAD") {
        res.end();
        return true;
      }
      createReadStream(join(root, file))
        .on("error", () => res.destroy())
        .pipe(res);
      return true;
    }
    if (Date.now() >= reset) {
      remaining = 120;
      reset = Date.now() + 60000;
    }
    requireTeam(remaining-- > 0, "Please wait a minute and try again.", 429);
    return false;
  }
  return teamServer({
    origin,
    verify,
    walletAuth: production?.walletAuth,
    serve,
    deployment: () => scope,
    service(user, session, input) {
      if (production) return service(user, session, input);
      requireTeam(
        actions.has(input.action),
        "This action is unavailable on the hosted pilot.",
        403,
      );
      if (input.action === "challenge")
        requireTeam(
          input.purpose === "direct" && input.delivery === "email",
          "Use a wallet confirmation invitation.",
        );
      return service(user, session, input);
    },
  });
}

import { createServer } from "node:http";
import { requireTeam, TeamError } from "./identity.mjs";
async function body(req) {
  requireTeam(
    req.headers["content-type"] === "application/json",
    "Expected JSON.",
  );
  let data = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    data += chunk;
    requireTeam(data.length <= 4096, "Request too large.", 413);
  }
  try {
    return JSON.parse(data);
  } catch {
    throw new TeamError("Invalid request.");
  }
}
export function teamServer({
  origin,
  verify,
  walletAuth,
  service,
  deployment,
  serve,
}) {
  return createServer({ maxHeaderSize: 32768 }, async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    try {
      if (serve?.(req, res)) return;
      requireTeam(
        req.method === "POST" &&
          req.url === "/api/team" &&
          req.headers.origin === origin,
        "Use the configured Payfold app.",
        403,
      );
      const input = await body(req);
      requireTeam(
        input && typeof input === "object" && !Array.isArray(input),
        "Invalid request.",
      );
      const scope = await deployment();
      if (
        walletAuth &&
        (input.action === "walletChallenge" || input.action === "walletVerify")
      ) {
        requireTeam(
          input.scope === scope,
          "This session changed. Reload Payfold before continuing.",
          409,
        );
        res.end(
          JSON.stringify(
            input.action === "walletChallenge"
              ? walletAuth.challenge(scope, input.wallet)
              : await walletAuth.verifySignature(scope, input),
          ),
        );
        return;
      }
      const auth = req.headers.authorization;
      requireTeam(
        auth?.startsWith("Bearer "),
        "Sign in with Privy to continue.",
        401,
      );
      const token = auth.slice(7);
      const user = walletAuth?.isWalletToken(token)
        ? (() => {
            requireTeam(
              input.scope === scope,
              "This session changed. Reload Payfold before continuing.",
              409,
            );
            return walletAuth.verifyToken(token, input.wallet, scope);
          })()
        : await verify(token, input.wallet);
      requireTeam(
        input.scope === scope,
        "This session changed. Reload Payfold before continuing.",
        409,
      );
      res.end(JSON.stringify(await service(user, scope, input)));
    } catch (e) {
      res.statusCode = e instanceof TeamError ? e.status : 500;
      res.end(
        JSON.stringify({
          error:
            e instanceof TeamError
              ? e.message
              : "Team service unavailable. Refresh the list before retrying.",
        }),
      );
    }
  });
}

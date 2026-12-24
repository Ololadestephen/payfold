import { payrollService } from "./payments.mjs";
import { randomUUID } from "node:crypto";
import { recoverMessageAddress, isAddressEqual } from "viem";
import { amount, display } from "../../src/amounts.ts";
import endpoints from "../../src/contributor/local-endpoints.json" with { type: "json" };
import { requireTeam, emailAddress, TeamError } from "./identity.mjs";

function proposal(input) {
  const email = emailAddress(input.email);
  const direct = input.purpose === "direct";
  const name = direct
    ? "Payment recipient"
    : typeof input.name === "string"
      ? input.name.trim()
      : "";
  requireTeam(
    name && name.length <= 80 && !/[\r\n]/.test(name),
    "Enter a name up to 80 characters.",
  );
  try {
    return {
      name,
      email,
      ...(direct ? { purpose: "direct" } : {}),
      shares: display(amount(input.shares)),
    };
  } catch {
    throw new TeamError(
      "Enter a positive Compute amount with up to 18 decimals.",
    );
  }
}

export function teamService({
  store,
  origin,
  mailer,
  payroll,
  localTeams,
  mainnet = false,
  persistentTeams = false,
  clock = Date.now,
}) {
  if (mainnet)
    requireTeam(
      origin === "https://payfold.heclab.xyz" &&
        mailer.live &&
        !mailer.testSender,
    );
  const selfService =
    mainnet || (origin === endpoints.appOrigin && localTeams === "links");
  const workspace = selfService && store.workspaceStore();
  const pay = payrollService({ store, origin, mailer, ...payroll, mainnet });
  const challenges = new Map();
  function prepare(user, scope, input, canEmail) {
    const draft = proposal(input);
    requireTeam(
      !user.emails.includes(draft.email),
      "Invite a different email from your sign-in account.",
    );
    const now = clock();
    for (const [key, value] of challenges)
      if (value.expires <= now) challenges.delete(key);
    requireTeam(challenges.size < 500, "Try again in a few minutes.", 429);
    // The signed request ID also identifies the saved row if the response is lost.
    const nonce = randomUUID();
    const expires = now + 300000;
    const sendMail =
      canEmail && !(draft.purpose === "direct" && input.delivery === "link");
    const message = [
      "Payfold team invitation",
      origin,
      "Treasury: " + user.wallet,
      draft.purpose === "direct"
        ? "Request a wallet for " + draft.shares + " Compute."
        : "Propose " + draft.shares + " Compute to one contributor.",
      sendMail ? "Send one invitation email." : "Create a local preview only.",
      "This message does not approve a token transfer or payment.",
      "Deployment: " + scope,
      "Expires: " + new Date(expires).toISOString(),
      "Request: " + nonce,
    ].join("\n");
    challenges.set(nonce, {
      id: user.id,
      wallet: user.wallet,
      scope,
      expires,
      draft,
      sendMail,
      message,
    });
    return { nonce, message };
  }
  async function issue(user, scope, input) {
    const item = challenges.get(input.nonce);
    requireTeam(
      item &&
        item.expires > clock() &&
        item.scope === scope &&
        item.id === user.id &&
        item.wallet === user.wallet,
      "Request expired. Review the invitation again.",
    );
    challenges.delete(input.nonce);
    const signer = await recoverMessageAddress({
      message: item.message,
      signature: input.signature,
    }).catch(() => null);
    requireTeam(
      signer && isAddressEqual(signer, user.wallet),
      "The treasury signature could not be verified.",
    );
    const { token, id, expires } = store.reserve(
      scope,
      user,
      item.draft,
      input.nonce,
    );
    const link = origin + "/#/join/" + token;
    if (!item.sendMail) {
      return {
        link,
        mail: "Preview",
        invitation: store.delivery(id, "Preview"),
      };
    }
    let mail = "Unconfirmed";
    try {
      mail = await mailer.send({
        email: item.draft.email,
        direct: item.draft.purpose === "direct",
        payer: user.wallet,
        id,
        link,
        expires,
      });
    } catch {
      // A lost response can follow delivery. Keep the link valid and never resend automatically.
    }
    return { mail, invitation: store.delivery(id, mail) };
  }
const walletPaymentActions = new Set([
  "list",
  "preparePayment",
  "confirmPayment",
  "resendPayment",
]);
  return async (user, scope, input) => {
    const { action, id, token } = input;
    if (user.walletAuth) {
      requireTeam(
        walletPaymentActions.has(action),
        "Sign in with email or Google for team workspaces and invitations.",
        403,
      );
    }
    const canEmail =
      mailer.live && (mainnet || user.wallet === mailer.treasury);
    if (
      workspace &&
      typeof action === "string" &&
      action.startsWith("workspace")
    ) {
      if (!user.walletAuth && action === "workspaceList") {
        store.payments.markRecipientSeen(scope, user);
      }
      if (input.delivery === "email" || action === "workspaceResend")
        requireTeam(
          canEmail,
          "Email is unavailable for this treasury. Create a private link instead.",
          403,
        );
      const {
        token: linkToken,
        delivery,
        ...result
      } = workspace(scope, user, input, persistentTeams);
      if (action === "workspaceReview") return result;
      const link = linkToken ? origin + "/#/join/" + linkToken : undefined;
      if (!delivery) return { ...result, link, canEmail: !!canEmail };
      let mail = "Unconfirmed";
      try {
        mail = await mailer.send({ ...delivery, link });
      } catch {
        // Keep the pending link usable after a timeout. Never automatically retry.
      }
      workspace.recordMail(delivery.id, mail);
      const fresh = workspace(
        scope,
        user,
        { action: "workspaceList" },
        persistentTeams,
      );
      return { ...fresh, id: result.id, link, mail, canEmail: true };
    }
    const canInvite = !mailer.live || canEmail || selfService;
    switch (action) {
      case "checkIn":
        store.payments.markRecipientSeen(scope, user);
        return { ok: true };
      case "list":
        if (user.walletAuth) {
          return {
            sent: [],
            received: [],
            live: canEmail,
            testSender: canEmail && mailer.testSender === true,
            canInvite: false,
            ...(pay.enabled(user)
              ? { payments: await pay.list(scope, user) }
              : {}),
          };
        }
        store.payments.markRecipientSeen(scope, user);
        return {
          ...store.list(scope, user),
          live: canEmail,
          testSender: canEmail && mailer.testSender === true,
          canInvite,
          ...(pay.enabled(user)
            ? { payments: await pay.list(scope, user) }
            : {}),
        };
      case "preparePayment":
        return pay.prepare(scope, user, {
          ...proposal({ ...input, purpose: "direct" }),
          ...(input.nativeGift !== undefined
            ? { nativeGift: input.nativeGift }
            : {}),
        });
      case "confirmPayment":
        return pay.finish(scope, user, input);
      case "resendPayment":
        return pay.resend(scope, user, input.id);
      case "paymentReceipt":
        return store.payments.receipt(scope, user, input.hash);
      case "review":
      case "accept":
      case "decline":
        return store.respond(scope, user, token, action);
      case "revoke":
      case "remove":
      case "rename":
        store.manage(scope, user, id, action, input.name);
        return {};
      case "challenge":
      case "issue":
        requireTeam(
          canInvite,
          "Only the configured treasury can send invitations.",
          403,
        );
        return action === "challenge"
          ? prepare(user, scope, input, canEmail)
          : issue(user, scope, input);
      default:
        throw new TeamError("Unknown team action.");
    }
  };
}

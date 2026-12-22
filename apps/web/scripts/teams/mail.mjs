import { getAddress, zeroAddress } from "viem";
import { emailAddress, requireTeam } from "./identity.mjs";
export function teamMailer(env, request = fetch) {
  if (env.PAYFOLD_MAIL !== "resend") return { live: false };
  const from = emailAddress(env.PAYFOLD_FROM);
  const treasury = getAddress(env.PAYFOLD_TREASURY);
  const apiKey = env.RESEND_API_KEY;
  requireTeam(
    treasury !== zeroAddress && apiKey?.startsWith("re_"),
    "Configure a treasury wallet and Resend sending key.",
  );
  return {
    live: true,
    treasury,
    async send({ email, payer, id, link, expires }) {
      const response = await request("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
          "Idempotency-Key": "payfold-invite-" + id,
        },
        body: JSON.stringify({
          from: "Payfold <" + from + ">",
          to: [email],
          subject: "Review your Payfold team invitation",
          text: [
            "You have a private invitation to review a Compute proposal on the Payfold test network.",
            "Treasury wallet: " + payer,
            "Open this link and sign in with the invited email to review or decline:",
            link,
            "This invitation expires " +
              new Date(expires).toUTCString() +
              ". It does not authorize a payment. Never share a wallet key or sign-in code. If you do not recognize this request, ignore it.",
          ].join("\n\n"),
        }),
      });
      if (!response.ok)
        return response.status >= 500 ? "Unconfirmed" : "Rejected";
      const result = await response.json();
      return result.id ? "Submitted" : "Unconfirmed";
    },
  };
}

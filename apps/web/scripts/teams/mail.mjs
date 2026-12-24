import { getAddress, zeroAddress } from "viem";
import { emailAddress, requireTeam } from "./identity.mjs";
export function teamMailer(env, request = fetch, mainnet = false) {
  if (env.PAYFOLD_MAIL !== "resend") return { live: false };
  const from = emailAddress(env.PAYFOLD_FROM);
  const treasury = mainnet ? undefined : getAddress(env.PAYFOLD_TREASURY);
  if (mainnet)
    requireTeam(
      from === "payments@payfold.heclab.xyz",
      "Use the verified Payfold sender.",
    );
  const apiKey = env.RESEND_API_KEY;
  requireTeam(
    treasury !== zeroAddress && apiKey?.startsWith("re_"),
    "Configure a treasury wallet and Resend sending key.",
  );
  return {
    live: true,
    testSender: from.endsWith("@resend.dev"),
    treasury,
    async send({
      email,
      payer,
      id,
      link,
      expires,
      direct,
      hash,
      shares,
      nativeGift,
      workspace,
      attempt,
    }) {
      const response = await request("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + apiKey,
          "Idempotency-Key": attempt
            ? "payfold-invite-" + id + "-r" + attempt
            : "payfold-invite-" + id,
        },
        body: JSON.stringify({
          from: "Payfold <" + from + ">",
          to: [email],
          subject: workspace
            ? "Join a team on Payfold"
            : hash
              ? mainnet
                ? "You received Compute on Elysium"
                : "You received Compute on the Payfold local fork"
              : direct
                ? "Confirm your wallet for a Payfold payment"
                : "Review your Payfold team invitation",
          text: workspace
            ? [
                "You’ve been invited to join a team on Payfold.",
                "Treasury wallet: " + payer,
                mainnet
                  ? "Sign in with the invited email to review the invitation."
                  : "Open this link on the computer running Payfold and sign in with the invited email to review the invitation.",
                link,
                "Expires " +
                  new Date(expires).toUTCString() +
                  ". Joining does not authorize a payment. Never share your sign-in code or wallet key.",
              ].join("\n\n")
            : hash
              ? [
                  mainnet
                    ? "Your wallet received " +
                      shares +
                      " Compute from " +
                      payer +
                      " on Elysium."
                    : "Your wallet received " +
                      shares +
                      " test Compute from " +
                      payer +
                      " on the local Elysium fork. These test funds have no cash value.",
                  ...(nativeGift && nativeGift !== "0"
                    ? [
                        mainnet
                          ? "This payment also included " +
                            nativeGift +
                            " HYPE to help cover future network fees on Elysium."
                          : "This payment also included " +
                            nativeGift +
                            " test HYPE on the local fork to help cover network fees.",
                      ]
                    : []),
                  mainnet
                    ? "Sign in with this email to view the payment. Your funds are already in your wallet."
                    : "Open Payfold on the test computer and sign in with this email to view your payment. You can keep Compute or try converting it to test USDC.",
                  link,
                  "No payment approval is needed. Never share a sign-in code or wallet key.",
                ].join("\n\n")
              : [
                  !mainnet
                    ? "This invitation is for a test network. No real funds will be transferred."
                    : "Payfold on Elysium",
                  direct
                    ? "Someone would like to send you Compute through Payfold. Confirm your receiving wallet first. No funds have been sent. The sender must still approve the transfer."
                    : "You have a private invitation to review a Compute proposal on Payfold.",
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

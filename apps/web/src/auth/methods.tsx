import development from "../network/development.json";
import { useEffect, useState } from "react";
import { Mail, LogIn } from "lucide-react";
import { appId, type LoginMethod } from "./access";

type Methods = { email: boolean; google: boolean; merge: boolean };

// Read only public flags from the same app configuration as the React SDK.
// Overriding loginMethods in Privy's modal can display a disabled method.
async function availableMethods(signal: AbortSignal): Promise<Methods> {
  const result = await fetch(
    development.privyApps + encodeURIComponent(appId),
    {
      headers: { "privy-app-id": appId },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal,
    },
  );
  if (!result.ok) throw Error("Unavailable");
  const data = await result.json();
  return {
    email: data.email_auth === true,
    google: data.google_oauth === true,
    merge: data.merge_accounts_by_email === true,
  };
}

export function SignInMethods({
  signIn,
  disabled,
  invitation = false,
  payment = false,
}: {
  signIn: (method: LoginMethod) => void;
  disabled: boolean;
  invitation?: boolean;
  payment?: boolean;
}) {
  const [methods, setMethods] = useState<Methods | null>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    void availableMethods(controller.signal)
      .then(setMethods, () => setMethods(null))
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, []);
  if (methods === undefined)
    return <p role="status">Checking sign-in options…</p>;
  if (!methods?.email && !methods?.google)
    return (
      <p role="status">
        Email and Google sign-in are unavailable.{" "}
        {invitation
          ? "Reopen your invitation in a moment."
          : "You can still use an existing wallet."}
      </p>
    );
  return (
    <>
      {methods.email && (
        <button
          className="choice"
          disabled={disabled}
          onClick={() => signIn("email")}
        >
          <Mail aria-hidden />
          Continue with email
        </button>
      )}
      {methods.google && (
        <button
          className="choice"
          disabled={disabled}
          onClick={() => signIn("google")}
        >
          <LogIn aria-hidden />
          Continue with Google
        </button>
      )}
      <p className="hint">
        Privy handles sign-in.{" "}
        {payment
          ? "Use your existing receiving wallet."
          : "You choose whether to create a wallet."}{" "}
        Signing in never approves a transaction.
        {methods.merge &&
          " Privy may combine sign-ins that use the same email address."}
      </p>
    </>
  );
}

import { useEffect, useState } from "react";
import type { Account } from "../../account";
import type { Config } from "../../network/local";
import { teamApi, type EmailPayment } from "./api";
import { dismissInvite } from "./link";

export function ReceivedPayment({
  account,
  config,
  hash,
  manage,
}: {
  account: Account;
  config: Config;
  hash: string;
  manage: () => void;
}) {
  const [payment, setPayment] = useState<EmailPayment | null>();
  useEffect(() => {
    let active = true;
    teamApi(account, config.deploymentBlockHash)
      .request("paymentReceipt", { hash })
      .then(
        (row) => {
          if (active)
            setPayment(
              row.hash === hash && row.recipient === account.address
                ? row
                : null,
            );
        },
        () => {
          if (active) setPayment(null);
        },
      );
    return () => {
      active = false;
    };
  }, [account, config, hash]);
  return (
    <>
      {payment === undefined ? (
        <p role="status">Checking payment…</p>
      ) : payment ? (
        <>
          <h2>{payment.shares} Compute received</h2>
          <p>From {payment.payer}</p>
          <p>Receiving wallet · {payment.recipient}</p>
          <p>
            Keep your Compute or convert it to test USDC in Portfolio.
            Converting requires test HYPE for gas.
          </p>
          <a
            className="primary"
            onClick={dismissInvite}
            href={"#/portfolio/" + account.address}
          >
            Open portfolio
          </a>
          <a
            className="textLink"
            onClick={dismissInvite}
            href={"#/transaction/" + hash}
          >
            View transaction
          </a>
        </>
      ) : (
        <>
          <p role="alert">
            We couldn’t open this payment. Check your sign-in email, wallet and
            local fork.
          </p>
          <button className="outline" onClick={manage}>
            Manage sign-in
          </button>
        </>
      )}
      <button className="textLink" onClick={dismissInvite}>
        Close payment
      </button>
    </>
  );
}

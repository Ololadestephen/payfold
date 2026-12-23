import { useEffect, useState } from "react";
import type { Account } from "../../account";
import { HypeGasPrompt } from "../../HypeGasPrompt";
import {
  evaluateGas,
  readNativeBalance,
  type GasStatus,
} from "../../network/gas";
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
  const [gasStatus, setGasStatus] = useState<GasStatus>();
  const [checkingGas, setCheckingGas] = useState(false);
  const [gasCheckCount, setGasCheckCount] = useState(0);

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

  useEffect(() => {
    if (!payment) {
      setGasStatus(undefined);
      return;
    }
    let active = true;
    setCheckingGas(true);
    void readNativeBalance(account.address).then((balance) => {
      if (active) {
        setGasStatus(evaluateGas(balance));
        setCheckingGas(false);
      }
    });
    return () => {
      active = false;
    };
  }, [account.address, payment, gasCheckCount]);

  return (
    <>
      {payment === undefined ? (
        <p role="status">Checking payment…</p>
      ) : payment ? (
        <>
          <h2>
            {payment.shares} Compute received
            {payment.nativeGift ? ` + ${payment.nativeGift} HYPE` : ""}
          </h2>
          <p>From {payment.payer}</p>
          <p>Receiving wallet · {payment.recipient}</p>
          {gasStatus && (
            <HypeGasPrompt
              address={account.address}
              verifiedFunds={true}
              status={gasStatus}
              refreshing={checkingGas}
              onRefresh={() => setGasCheckCount((n) => n + 1)}
            />
          )}
          <p>
            Open Portfolio to keep your Compute, redeem the four assets, convert
            to USDC, or borrow against your holdings.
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
            We couldn’t open this payment. Check your sign-in email and
            receiving wallet.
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

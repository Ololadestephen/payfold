import { useEffect, useState } from "react";
import { isAddress, zeroAddress, type Address } from "viem";
import { display } from "../amounts";
import { readRecipientGas, type RecipientGasInfo } from "./gasGift";

type Props = {
  id: string;
  recipient?: string;
  gasInfo?: RecipientGasInfo;
  skipLookup?: boolean;
  enabled: boolean;
  value: string;
  disabled?: boolean;
  onToggle: (next: boolean, suggested?: string) => void;
  onChange: (value: string) => void;
};

export function GasGiftOption({
  id,
  recipient,
  gasInfo,
  skipLookup,
  enabled,
  value,
  disabled,
  onToggle,
  onChange,
}: Props) {
  const validRecipient =
    recipient && isAddress(recipient.trim()) && recipient.trim() !== zeroAddress
      ? (recipient.trim() as Address)
      : undefined;
  const [fetched, setFetched] = useState<RecipientGasInfo>();

  useEffect(() => {
    if (skipLookup || gasInfo || !validRecipient) {
      setFetched(undefined);
      return;
    }
    let active = true;
    void readRecipientGas(validRecipient).then((result) => {
      if (active) setFetched(result);
    });
    return () => {
      active = false;
    };
  }, [validRecipient, gasInfo, skipLookup]);

  const info = gasInfo ?? fetched;

  const suggested =
    info && info.suggested > 0n ? display(info.suggested) : undefined;

  return (
    <div className="gasGiftBox">
      <label className="includeUnassigned" htmlFor={id + "-toggle"}>
        <input
          id={id + "-toggle"}
          type="checkbox"
          disabled={disabled}
          checked={enabled}
          onChange={(e) => onToggle(e.target.checked, suggested)}
        />
        <span>Include gas for recipient (optional HYPE gift)</span>
      </label>
      {info?.low && (
        <p className="hint">
          {info.balance === 0n
            ? "This wallet has 0 HYPE on this network. You can optionally include a little HYPE to help cover future network fees."
            : `This wallet has ${display(info.balance)} HYPE. You can optionally include extra HYPE for future network fees.`}
        </p>
      )}
      {enabled && (
        <div className="gasGiftInput">
          <label htmlFor={id + "-amount"}>
            Extra HYPE for recipient
            <input
              id={id + "-amount"}
              inputMode="decimal"
              autoComplete="off"
              disabled={disabled}
              placeholder={suggested ?? "0.001"}
              value={value}
              onChange={(e) => onChange(e.target.value)}
            />
          </label>
          <p className="hint">
            Sent atomically in the same transaction. Never deducted from the
            promised Compute. Your own network fees are paid separately.
            {suggested
              ? ` Current fee-based suggestion: ${suggested} HYPE.`
              : ""}
          </p>
        </div>
      )}
    </div>
  );
}

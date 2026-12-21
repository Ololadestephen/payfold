import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Copy, Link2, X, ChevronDown, Box, ArrowUpRight } from "lucide-react";
import endpoints from "./network/montra-endpoints.json";
import { assets, compute, type Config } from "./network/protocol";
import { display } from "./amounts";

export function short(text: string) {
  return text.slice(0, 6) + "…" + text.slice(-4);
}
const MILLISECONDS_PER_SECOND = 1_000;

export function date(value: bigint) {
  return (
    new Date(Number(value) * MILLISECONDS_PER_SECOND).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: "UTC",
    }) + " UTC"
  );
}

export function CopyValue({
  value,
  label,
  full = false,
  link = false,
}: {
  value: string;
  label: string;
  full?: boolean;
  link?: boolean;
}) {
  const [note, setNote] = useState<{ value: string; text: string }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latestCopy = useRef(0);
  useEffect(
    () => () => {
      latestCopy.current++;
      clearTimeout(timer.current);
    },
    [value],
  );
  async function copy() {
    const request = ++latestCopy.current;
    let text: string;
    try {
      await navigator.clipboard.writeText(value);
      text = "Copied";
    } catch {
      text = "Select to copy";
    }
    if (request !== latestCopy.current) return;
    clearTimeout(timer.current);
    setNote({ value, text });
    timer.current = setTimeout(() => setNote(undefined), 2200);
  }
  const feedback = note?.value === value ? note.text : undefined;
  return (
    <button
      className={"copy " + (link ? "outline" : "") + (full ? " full" : "")}
      onClick={copy}
      aria-label={"Copy " + label}
      title={value}
    >
      {link ? (
        <>
          <Link2 size={16} />
          {feedback || "Copy link"}
        </>
      ) : (
        <>
          {full ? value : short(value)}
          {feedback ? (
            <span aria-live="polite">{feedback}</span>
          ) : (
            <Copy size={14} />
          )}
        </>
      )}
    </button>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-name"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="row">
          <h2 id="dialog-name">{title}</h2>
          <button className="icon" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function Coin({ i }: { i: number }) {
  const art = [
    <path d="M2 12Q11 2 22 10V17Q11 23 2 12M6 12Q12 6 18 12Q12 19 6 12M10 12L13 10L15 13L12 15ZM12 4V20" />,
    <path d="m3 18 6-12 6 12M15 6l6 12M6 14h6" strokeWidth="2.5" />,
    <path d="M3 17C9 11 15 8 23 6M4 9L16 17H20L14 13M6 17H2" />,
    <>
      <path d="M4 16v-7l1 3q3-6 7 0 5-6 7 0v4M12 12v4" />
      <ellipse
        cx="12"
        cy="12"
        rx="11"
        ry="5"
        transform="rotate(-33 12 12)"
        strokeWidth="1"
      />
    </>,
  ];
  return (
    <span className={"coin coin" + i}>
      <svg
        aria-hidden="true"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      >
        {art[i]}
      </svg>
    </span>
  );
}

type DeliveryProps = { floors: readonly bigint[]; block: bigint } & (
  | { kind: "estimate"; values?: readonly bigint[] }
  | { kind: "redemption"; values: readonly bigint[] }
  | { kind: "settlement"; values: readonly bigint[] }
  | { kind: "replacement"; previous: readonly bigint[] }
);

export function Delivery(props: DeliveryProps) {
  const { floors, block, kind } = props;
  const paid = kind === "settlement";
  const comparing = kind === "replacement";
  const minimums = comparing ? props.previous : floors;
  const values = comparing ? floors : props.values;
  const minimumLabel = comparing
    ? "Previous minimum"
    : kind === "redemption"
      ? "Suggested minimum"
      : "Minimum agreed";
  const outputLabel = {
    estimate: "Estimated now",
    redemption: "Estimated from redemption",
    settlement: "Actually received",
    replacement: "New minimum",
  }[kind];
  return (
    <div className="delivery">
      <div className="row">
        <h2>
          {paid
            ? "Recipient received"
            : kind === "redemption"
              ? "Redemption estimate"
              : "Required delivery"}
        </h2>
        <span className="block">
          <Box size={14} />
          Block {block.toLocaleString("en-US")}
        </span>
      </div>
      <table role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              Asset
            </th>
            <th scope="col" role="columnheader">
              {minimumLabel}
            </th>
            <th scope="col" role="columnheader">
              {outputLabel}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {assets.map(({ symbol, decimals }, i) => {
            const value = values?.[i];
            const floor = minimums[i];
            const shortfall =
              kind === "estimate" && value !== undefined && value < floors[i]
                ? floors[i] - value
                : undefined;
            return (
              <tr key={symbol} role="row">
                <th scope="row" role="rowheader">
                  <span className="asset">
                    <Coin i={i} />
                    {symbol}
                  </span>
                </th>
                <td role="cell">
                  <span className="mobileColumn" aria-hidden="true">
                    {minimumLabel}
                  </span>
                  {floor === undefined ? "—" : display(floor, decimals)}
                </td>
                <td role="cell" className={shortfall ? "danger" : ""}>
                  <span className="mobileColumn" aria-hidden="true">
                    {outputLabel}
                  </span>
                  {value === undefined ? "—" : display(value, decimals)}
                  {shortfall !== undefined && (
                    <small>Short by {display(shortfall, decimals)}</small>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export const MONTRA_SECURITY_DOCS = endpoints.security;

export function Details({
  config,
  children,
}: {
  config: Config;
  children?: ReactNode;
}) {
  return (
    <details>
      <summary>
        Invoice details <ChevronDown size={17} />
      </summary>
      <div className="detailList">
        {children}
        <span>Network</span>
        <strong>Local Elysium fork · 31337</strong>
        <span>Settlement contract</span>
        <CopyValue value={config.address} full label="settlement contract" />
        <span>Compute</span>
        <CopyValue value={compute} full label="Compute address" />
        {assets.map((a) => (
          <div key={a.symbol}>
            <span>{a.symbol}</span>
            <CopyValue value={a.address} full label={a.symbol + " address"} />
          </div>
        ))}
        <a href={MONTRA_SECURITY_DOCS} target="_blank" rel="noreferrer">
          Montra asset risks <ArrowUpRight size={14} />
        </a>
      </div>
    </details>
  );
}

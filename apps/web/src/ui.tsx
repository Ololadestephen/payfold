import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Copy, Link2, X, ChevronDown, Box, ArrowUpRight } from "lucide-react";
import { assets, compute, type Config } from "./protocol";
import { display } from "./amounts";

export function short(text: string) {
  return text.slice(0, 6) + "…" + text.slice(-4);
}
export function date(value: bigint) {
  return (
    new Date(Number(value) * 1000).toLocaleString("en-US", {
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
  const [note, setNote] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setNote("Copied");
    } catch {
      setNote("Select to copy");
    }
    setTimeout(() => setNote(""), 2200);
  }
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
          {note || "Copy link"}
        </>
      ) : (
        <>
          {full ? value : short(value)}
          {note ? <span aria-live="polite">{note}</span> : <Copy size={14} />}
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

function Coin({ i }: { i: number }) {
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

export function Delivery({
  floors,
  values,
  block,
  paid = false,
  previous,
}: {
  floors: readonly bigint[];
  values?: readonly bigint[];
  block: bigint;
  paid?: boolean;
  previous?: readonly bigint[];
}) {
  const minimumLabel = previous ? "Previous minimum" : "Minimum agreed";
  const outputLabel = paid
    ? "Actually received"
    : previous
      ? "New minimum"
      : "Estimated now";
  return (
    <div className="delivery">
      <div className="row">
        <h2>{paid ? "Recipient received" : "Recipient receives at least"}</h2>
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
            const v = values?.[i],
              shortfall = v !== undefined && v < floors[i];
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
                  {previous
                    ? previous[i] === undefined
                      ? "—"
                      : display(previous[i], decimals)
                    : display(floors[i], decimals)}
                </td>
                <td role="cell" className={shortfall ? "danger" : ""}>
                  <span className="mobileColumn" aria-hidden="true">
                    {outputLabel}
                  </span>
                  {v === undefined ? "—" : display(v, decimals)}
                  {shortfall && (
                    <small>Short by {display(floors[i] - v!, decimals)}</small>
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
        <a
          href="https://composites.montramarkets.xyz/docs/security"
          target="_blank"
          rel="noreferrer"
        >
          Montra asset risks <ArrowUpRight size={14} />
        </a>
      </div>
    </details>
  );
}

export function FoldArt() {
  return (
    <svg viewBox="0 0 210 136" className="foldArt" aria-hidden="true">
      <defs>
        <linearGradient id="top" x2="90%" y2="68%">
          <stop stopColor="#b7eaff" />
          <stop offset="1" stopColor="#4563ff" />
        </linearGradient>
        <linearGradient id="mid" x2="90%" y2="35%">
          <stop stopColor="#8eabff" />
          <stop offset="1" stopColor="#3048ed" />
        </linearGradient>
        <linearGradient id="bottom" x2="40%" y2="90%">
          <stop stopColor="#788fff" />
          <stop offset="1" stopColor="#182cc0" />
        </linearGradient>
        <pattern id="lines" width="4" height="4" patternUnits="userSpaceOnUse">
          <path d="M0 0v4" stroke="#fff" opacity=".25" />
        </pattern>
      </defs>
      {[40, 21, 2].map((y, i) => (
        <g transform={`translate(0,${y})`} key={y}>
          <path
            d="M25 42 109 4 192 39 107 80Z"
            fill={["url(#bottom)", "url(#mid)", "url(#top)"][i]}
            stroke="#f4f8ff"
            strokeWidth=".8"
          />
          <path d="M25 42 107 80 192 39 107 55Z" fill="#071b9a" opacity=".35" />
          <path d="M25 42 109 4 107 55Z" fill="#fff" opacity=".24" />
          <path d="M107 55 109 4 192 39Z" fill="url(#lines)" />
        </g>
      ))}
    </svg>
  );
}

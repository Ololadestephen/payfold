import { useState } from "react";
import { Layers, FileText } from "lucide-react";
import { assets } from "../network/montra";
import { AssetBreakdown } from "./Calculator";
import type { Payout } from "./usePayout";
import { display } from "../amounts";
import { dollars } from "../network/valuation";
import { payoutChoices } from "../invoice/payoutDraft";
import { Coin } from "../ui";
import logo from "../assets/fold.svg";
import "./folder.css";

// Adapted from React Bits Folder (David Haz), https://reactbits.dev/components/folder.
// See public/react-bits-license.txt. Fixed flap geometry with two keyboard-accessible
// views, so there is no need for a render loop, WebGL or a drag gesture.
function FolderFace() {
  return (
    <svg className="folder-face" viewBox="0 0 440 220" aria-hidden="true">
      <defs>
        <clipPath id="fold-face">
          <path d="M0 43Q0 26 17 26H244C265 26 265 0 286 0H423Q440 0 440 17V202Q440 220 422 220H18Q0 220 0 202Z" />
        </clipPath>
      </defs>
      <g clipPath="url(#fold-face)">
        <rect width="440" height="220" fill="currentColor" />
        <g fill="none" stroke="white" strokeWidth=".75" opacity=".46">
          {Array.from({ length: 36 }, (_, i) => (
            <path
              key={i}
              d={`M${-30 + i * 2} ${264 + i * 2} C ${190 + i * 4} ${120 + i * 3} ${228 + i * 2} ${320 - i * 4} 470 ${-54 + i * 7}`}
            />
          ))}
        </g>
        <g transform="translate(32 60) scale(1.1)" fill="white">
          <path d="M3 8 17 2v29L3 37z" opacity=".62" />
          <path d="M3 8 17 2h17L20 18 3 26z" />
          <path d="m20 18 14-16v16l-14 8z" opacity=".8" />
        </g>
      </g>
    </svg>
  );
}

export function InvoiceFolder({ payout }: { payout?: Payout }) {
  const value =
    payout?.price && payout.shares
      ? dollars(payout.shares, payout.price)
      : !payout || (!payout.inShares && payout.input === "100")
        ? "$100.00"
        : "Compute";
  const [inside, setInside] = useState(false);
  return (
    <div className="folder-root">
      <div className="folder-stage" data-open={inside}>
        <span className="folder-layer folder-back" />
        <span className="folder-layer folder-item spare" />
        <span className="folder-layer folder-item slip" aria-hidden="true">
          <span className="slipHead">
            <span>
              <img src={logo} alt="" width="24" height="26" />
              Payfold
            </span>
            Example invoice
          </span>
          {inside ? (
            <span className="slipAssets">
              {assets.map(({ symbol }, i) => (
                <span key={symbol}>
                  <Coin i={i} />
                  {symbol}
                </span>
              ))}
            </span>
          ) : (
            <>
              <span className="slipAmount">{value}</span>
              <span className="slipRow">
                Montra Compute
                <span>
                  {assets.map(({ symbol }, i) => (
                    <Coin i={i} key={symbol} />
                  ))}
                </span>
              </span>
            </>
          )}
        </span>
        <button
          type="button"
          className="folder-button"
          aria-expanded={inside}
          aria-label={
            inside
              ? "View example invoice"
              : "View assets in the example invoice"
          }
          onClick={() => setInside(!inside)}
        >
          <span className="folder-layer folder-front">
            <FolderFace />
            <span className="folderToggle">
              {inside ? <FileText /> : <Layers />}
              {inside ? "View example invoice" : "View assets"}
            </span>
          </span>
        </button>
      </div>
      {inside && payout && (
        <div className="folderDetails">
          <strong>
            {value}{" "}
            {payout.shares && <small>{display(payout.shares)} Compute</small>}
          </strong>
          <AssetBreakdown quote={payout.quote} />
          <small>
            {payout.quote
              ? "Estimated at block " + payout.quote.at.toLocaleString("en-US")
              : "See calculator for availability"}
          </small>
          <div>
            {payoutChoices.map((choice, i) => (
              <button
                className="textLink"
                key={choice}
                onClick={() => {
                  payout.select(choice);
                  document.getElementById("payout-" + i)?.focus();
                }}
              >
                {choice}
              </button>
            ))}
          </div>
        </div>
      )}
      <span className="srOnly" role="status">
        {inside
          ? "Compute contains " + assets.map((a) => a.symbol).join(", ")
          : "Example invoice in Montra Compute."}
      </span>
    </div>
  );
}

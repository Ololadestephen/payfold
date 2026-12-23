import { useState } from "react";
import { ArrowDownLeft } from "lucide-react";
import { create } from "qrcode";
import type { Address } from "viem";
import { NETWORK_NAME } from "../../network/local";
import { CopyValue, Modal } from "../../ui";

function AddressCode({ address }: { address: Address }) {
  const { modules } = create(address);
  const { size } = modules;
  let path = "";
  modules.data.forEach((dark, index) => {
    if (dark)
      path +=
        "M" + (index % size) + " " + Math.floor(index / size) + "h1v1h-1Z";
  });
  // Four clear modules on every side keep the address scannable.
  return (
    <svg
      role="img"
      aria-label="Wallet address QR code"
      className="receiveCode"
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      shapeRendering="crispEdges"
    >
      <path d={path} fill="#111e39" />
    </svg>
  );
}

export function Receive({ address }: { address: Address }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="outline" onClick={() => setOpen(true)}>
        <ArrowDownLeft size={17} />
        Receive
      </button>
      {open && (
        <Modal title="Receive funds" onClose={() => setOpen(false)}>
          <p>
            Share this address for payments on {NETWORK_NAME}. Check the network
            before sending.
          </p>
          <AddressCode address={address} />
          <CopyValue full label="receiving address" value={address} />
        </Modal>
      )}
    </>
  );
}

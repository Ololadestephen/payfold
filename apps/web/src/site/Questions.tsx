import { useState } from "react";
import { Plus } from "lucide-react";
import { LOCAL_CHAIN_ID, SANDBOX } from "../network/local";
import { MAINNET } from "../network/release";

type Question = readonly [question: string, answer: string, featured?: true];

const topics: { title: string; items: Question[] }[] = [
  {
    title: "Getting started",
    items: [
      [
        "What is Compute?",
        "Compute is a Montra composite on Elysium. One share holds four tokens together — wNVDAx, EQANT, EQSPCX and EQMU. The value of a share can change.",
        true,
      ],
      [
        "Does the recipient need a wallet?",
        "No. Send to their email and Privy finds or creates a wallet for them. They can sign in later with that email. If they already have an Elysium wallet, you can pay its address directly.",
        true,
      ],
      [
        "How do I sign in?",
        "Choose Sign in, then email, Google or a browser wallet. Use the same account each time to see the same funds. Never share your verification code, recovery phrase or private key.",
      ],
      [
        "Which network should I use?",
        MAINNET
          ? "Use Elysium mainnet (chain ID 99901). Payments use real funds. Check the network in both wallets before sending."
          : `This ${SANDBOX ? "sandbox" : "local fork"} uses test funds on chain ${LOCAL_CHAIN_ID}. Both people need access to the same session. Never send real funds here.`,
      ],
    ],
  },
  {
    title: "Sending payments",
    items: [
      [
        "What do I need to send a payment?",
        "You need Compute for the payment and HYPE for network fees. For email payments, sign in with a verified email or Google account. Pick Send payment and double-check the recipient before signing.",
      ],
      [
        "Can I include gas for the recipient?",
        "Yes. Add an optional HYPE gift when you pay someone, or set a gift for each invoice in a batch. It arrives with the payment. Your wallet also needs enough HYPE to cover your own fees.",
        true,
      ],
      [
        "Does a USD amount lock in a dollar value?",
        "No. Payfold uses the current estimate to calculate shares. Check the exact Compute amount before signing. Its dollar value can change before the recipient converts it.",
      ],
      [
        "Why does my wallet ask for more than one signature?",
        "An approval lets Payfold spend the exact amount. A separate signature sends the payment. If an old approval differs, clear it first. An approval alone never confirms payment.",
      ],
      [
        "Can I undo a payment?",
        "A confirmed transfer is final, even if you mistyped the email or wallet address. Only the recipient can send the funds back. Check the full address and amount before you sign.",
      ],
    ],
  },
  {
    title: "Receiving and converting",
    items: [
      [
        "How do I access a payment sent by email?",
        "Sign in to Payfold with the exact email the sender used, then open Portfolio. The transfer goes to your wallet before the notification arrives. You don’t need HYPE to receive it.",
      ],
      [
        "Can I convert my payment to USDC?",
        "Keep the Compute shares and open Portfolio. Choose Convert to USDC, check the quote and minimum, then sign the swap. The amount depends on available liquidity and prices.",
        true,
      ],
      [
        "What happens if I redeem Compute?",
        "Redeeming exchanges shares for the four tokens inside them. Check each minimum before signing. To convert Compute directly to USDC instead, keep the shares until you swap.",
      ],
      [
        "Can I send USDC to another wallet?",
        "After conversion, choose Send USDC in Portfolio. Confirm the destination supports USDC on Elysium, especially if it’s an exchange. Sending to another network requires a separate bridge.",
      ],
      [
        "Why do I need HYPE after getting paid?",
        "Elysium charges gas in HYPE when you send, redeem, swap or borrow. If your balance is zero, fund that wallet with HYPE on Elysium before continuing.",
      ],
    ],
  },
  {
    title: "Invoices and teams",
    items: [
      [
        "When do I need an invoice?",
        "Use an invoice to request a specific amount, set an expiry and choose shares or the underlying assets. For a direct payment you can skip the invoice. A direct transfer won’t settle an open invoice.",
      ],
      [
        "Can I change or cancel an invoice?",
        "The recipient can cancel or replace an open invoice. A replacement gives the payer new terms to review. A paid invoice can’t be changed or paid again.",
      ],
      [
        "What does an asset minimum protect?",
        "It sets the least you’ll accept of each token. If any asset falls short, the entire payment reverts. Gas may still be spent and your approval may remain. Minimums don’t guarantee a dollar value.",
      ],
      [
        "Do I need to create a team first?",
        "No. Use Send payment for a one-off transfer. Create a team to invite people and reuse their receiving addresses. Accepting a team invitation doesn’t move any funds.",
      ],
      [
        "How do I pay several people together?",
        "Open Team and add 2 to 12 invoice links. Review each recipient, the total Compute and any HYPE gifts. If one payment or gift fails, the whole batch reverts. You can export verified payments as a CSV.",
      ],
    ],
  },
  {
    title: "Borrow and Earn",
    items: [
      [
        "Where does the USDC for loans come from?",
        "Individual lenders publish fixed-term offers in Earn. Each lender sets the amount, Compute collateral, repayment and term. Borrowing depends on a matching offer and the lender’s available funds.",
      ],
      [
        "What happens to my Compute when I borrow?",
        "Payfold locks your pledged shares when you receive USDC. Repay the full agreed amount before the grace deadline to get all your collateral back. Paying early doesn’t reduce the amount due.",
      ],
      [
        "What if I miss the repayment deadline?",
        "The usual grace period is 48 hours after the due date. After grace ends, repayment closes. On default the lender gets up to 80% of your pledged Compute and you keep the rest. You could lose more than you borrowed.",
      ],
      [
        "What if USDC transfers are paused?",
        "Before grace ends, a borrower with the full repayment balance can request an extension if Payfold’s zero-value USDC transfer fails. The new deadline is 48 hours from that request, up to 14 days past due. Some transfer restrictions won’t trigger this option.",
      ],
      [
        "Is a lender’s return guaranteed?",
        "No. An open offer earns nothing. If the borrower repays, you receive the agreed USDC. If direct delivery fails, check Earn for held USDC to withdraw. On default your share of the collateral may be worth less than you lent.",
      ],
    ],
  },
  {
    title: "Receipts and troubleshooting",
    items: [
      [
        "How do I check a payment?",
        "Open Activity and select a transaction. For an invoice, open its link or enter its number to check the recipient, shares spent and amounts delivered without signing in.",
      ],
      [
        "What if the payment email never arrives?",
        "Check the original transaction in Activity before paying again. If it succeeded, share the receipt with the recipient and ask them to sign in with the same email. A missing notification doesn’t reverse a payment.",
      ],
      [
        "My transaction is still pending. Should I retry?",
        "Wait and check the original transaction hash. A delayed confirmation or a network error can leave the result unclear. Only retry once you know the original payment failed.",
      ],
      [
        "Who can see my payment?",
        "Wallet addresses, amounts and transactions are public on Elysium. Payfold keeps email addresses and team records off chain. Share private invitation links only with the intended recipient.",
      ],
    ],
  },
];

function Questions({ items }: { items: Question[] }) {
  return (
    <div className="questions">
      {items.map(([question, answer]) => (
        <details key={question}>
          <summary>
            {question}
            <Plus aria-hidden="true" />
          </summary>
          <p>{answer}</p>
        </details>
      ))}
    </div>
  );
}

export function CommonQuestions() {
  const featured = topics.flatMap(({ items }) =>
    items.filter(([, , show]) => show),
  );
  return <Questions items={featured} />;
}

export function FAQ() {
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase().split(/\s+/);
  const groups = topics
    .map(({ title, items }) => ({
      title,
      items: items.filter(([question, answer]) => {
        const text = [title, question, answer].join(" ").toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter(({ items }) => items.length);
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <article className="reading faq">
      <h1>
        Frequently asked <em>questions</em>
      </h1>
      <label htmlFor="faq-search">Search questions and answers</label>
      <input
        id="faq-search"
        type="search"
        value={search}
        placeholder="Try email, HYPE or USDC"
        onChange={(event) => setSearch(event.target.value)}
      />
      <p role="status">
        {search.trim() &&
          (count
            ? `${count} ${count === 1 ? "question" : "questions"} found`
            : "No matches. Try a different word.")}
      </p>
      {groups.map(({ title, items }) => (
        <section key={title}>
          <h2>{title}</h2>
          <Questions items={items} />
        </section>
      ))}
    </article>
  );
}

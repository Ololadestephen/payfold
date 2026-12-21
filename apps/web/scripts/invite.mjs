import { readFile } from "node:fs/promises";
import {
  createInvitation,
  invitationPort,
  invitationHost,
  invitationServer,
  proposalFor,
} from "./invitation-server.mjs";

const [email, amount] = process.argv.slice(2);
try {
  const config = JSON.parse(
    await readFile(new URL("../public/local.json", import.meta.url)),
  );
  const { mail, review } = createInvitation(proposalFor(config, email, amount));
  const server = invitationServer(review);
  server.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(invitationPort, invitationHost, () => {
    console.log(
      `Local mailbox for ${mail.email}\nInvitation: ${mail.link}\nVerification code: ${mail.code}\nExpires in 15 minutes. Stop with Ctrl+C to revoke.`,
    );
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

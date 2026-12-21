import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { createServer } from "node:http";
import {
  formatUnits,
  getAddress,
  isAddress,
  isHash,
  maxUint256,
  parseUnits,
  zeroAddress,
} from "viem";

import endpoints from "../src/contributor/local-endpoints.json" with { type: "json" };

const { appOrigin, invitationPath, mailboxHost } = endpoints;
export const invitationPort = endpoints.mailboxPort;
export const invitationHost = mailboxHost;
const maxAttempts = 5;
const lifetimeMs = 15 * 60 * 1000;

export function proposalFor(config, email, amount) {
  if (!/^[a-z0-9._+-]{1,64}@[a-z0-9-]{1,50}\.test$/i.test(email ?? ""))
    throw Error("Use a fictional email on a .test domain.");
  if (!/^\d{1,78}(\.\d{1,18})?$/.test(amount ?? ""))
    throw Error("Enter a positive Compute amount with up to 18 decimals.");
  const shares = parseUnits(amount, 18);
  const { payer, deploymentBlockHash } = config;
  if (shares <= 0n || shares > maxUint256)
    throw Error("Compute amount is out of range.");
  if (
    !isAddress(payer) ||
    payer === zeroAddress ||
    !isHash(deploymentBlockHash)
  )
    throw Error("Start the local fork to load the test payer and deployment.");
  return {
    email: email.toLowerCase(),
    shares: formatUnits(shares, 18),
    payer: getAddress(payer),
    deploymentBlockHash,
  };
}

const digest = (value) => createHash("sha256").update(value).digest();

export function createInvitation(proposal, now = Date.now) {
  const secret = randomBytes(32).toString("hex");
  const code = String(randomInt(100_000_000)).padStart(8, "0");
  const secretHash = digest(secret);
  const codeHash = digest(code);
  const expiresAt = now() + lifetimeMs;
  let attempts = 0;
  let used = false;
  return {
    mail: {
      link: `${appOrigin}/#/invite/${secret}`,
      code,
      email: proposal.email,
    },
    review(input) {
      const { token, otp, action } = input ?? {};
      if (
        used ||
        now() >= expiresAt ||
        attempts === maxAttempts ||
        typeof token !== "string" ||
        !/^[a-f0-9]{64}$/.test(token) ||
        !timingSafeEqual(digest(token), secretHash)
      )
        return;
      if (
        typeof otp !== "string" ||
        !/^\d{8}$/.test(otp) ||
        !timingSafeEqual(digest(otp), codeHash)
      ) {
        attempts++;
        return;
      }
      if (action === "review") return proposal;
      if (action === "accept" || action === "decline") {
        used = true;
        return action === "accept" ? proposal : { declined: true };
      }
    },
  };
}

async function readBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 512) throw Error("Request too large.");
  }
  return JSON.parse(body);
}

export function invitationServer(review) {
  return createServer(async (request, response) => {
    const host = `${mailboxHost}:${response.socket.localPort}`;
    response.setHeader("Cache-Control", "no-store");
    if (
      request.headers.host !== host ||
      request.headers.origin !== appOrigin ||
      request.url !== invitationPath
    ) {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("Access-Control-Allow-Origin", appOrigin);
    if (request.method === "OPTIONS") {
      response
        .writeHead(204, {
          "Access-Control-Allow-Methods": "POST",
          "Access-Control-Allow-Headers": "content-type",
        })
        .end();
      return;
    }
    if (
      request.method !== "POST" ||
      request.headers["content-type"] !== "application/json"
    ) {
      response.writeHead(405).end();
      return;
    }

    response.setHeader("Content-Type", "application/json");
    try {
      const result = review(await readBody(request));
      if (result) response.writeHead(200).end(JSON.stringify(result));
      else response.writeHead(403).end("{}");
    } catch {
      response.writeHead(400).end("{}");
    }
  });
}

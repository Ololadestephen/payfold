import { createServer } from "node:http";
import { allowedRequest, maxGas, rpcError, validRequest } from "./policy.mjs";

const gasLimit = `0x${maxGas.toString(16)}`;

const maxBody = 64 * 1024;
const maxResponse = 2 * 1024 * 1024;
const maxBatch = 24;
const maxActive = 12;
// A single invoice refresh can verify the deployment more than once.
const ratePerSecond = 240;

async function readJson(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error("Payload too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function forward(upstream, item, signal) {
  try {
    const outgoing = {
      jsonrpc: "2.0",
      id: item.id,
      method: item.method,
      params: item.params ?? [],
    };
    if (["eth_call", "eth_estimateGas"].includes(item.method)) {
      const [call, ...block] = outgoing.params;
      outgoing.params = [{ gas: gasLimit, ...call }, ...block];
    }
    const response = await fetch(upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(outgoing),
      redirect: "error",
      signal,
    });
    if (!response.ok || !response.body) throw new Error("Node unavailable");
    const reply = await readJson(response.body, maxResponse);
    if (reply?.jsonrpc !== "2.0" || reply?.id !== item.id)
      throw new Error("Invalid node reply");
    if (reply.error) {
      if (
        reply.error.code === 3 &&
        typeof reply.error.data === "string" &&
        /^0x[0-9a-f]*$/i.test(reply.error.data)
      ) {
        const reverted = rpcError(item.id, 3, "Execution reverted");
        reverted.error.data = reply.error.data;
        return reverted;
      }
      return rpcError(item.id, -32000, "Sandbox node rejected the request.");
    }
    if (!Object.hasOwn(reply, "result")) throw new Error("Missing node result");
    return { jsonrpc: "2.0", id: item.id, result: reply.result };
  } catch {
    return rpcError(
      item.id,
      -32000,
      "Sandbox node unavailable. Check transaction status before retrying.",
    );
  }
}

function json(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

// This process serves a loopback rehearsal. The upstream is never supplied by a request.
export function createSandboxGateway({
  upstream,
  origin,
  walletOrigin,
  port,
  manifest,
  scope,
}) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(upstream))
    throw new Error("Sandbox upstream must be a loopback Anvil node.");
  if (walletOrigin && !/^chrome-extension:\/\/[a-p]{32}$/.test(walletOrigin))
    throw new Error("Expected one exact Chrome extension origin.");
  let active = 0;
  let rateStart = Date.now();
  let accepted = 0;
  return createServer(
    { requestTimeout: 15_000, headersTimeout: 5_000 },
    async (request, response) => {
      const requestOrigin = request.headers.origin;
      if (
        request.headers.host !== `127.0.0.1:${port}` ||
        (requestOrigin &&
          requestOrigin !== origin &&
          requestOrigin !== walletOrigin)
      ) {
        json(response, 403, { error: "Origin not permitted." });
        return;
      }
      response.setHeader(
        "Access-Control-Allow-Origin",
        requestOrigin ?? origin,
      );
      response.setHeader("Vary", "Origin");
      if (request.url === "/sandbox.json" && request.method === "GET") {
        json(response, 200, manifest);
        return;
      }
      if (request.url !== "/rpc") {
        json(response, 404, { error: "Unknown sandbox endpoint." });
        return;
      }
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "content-type",
        });
        response.end();
        return;
      }
      if (
        request.method !== "POST" ||
        request.headers["content-type"]?.split(";")[0] !== "application/json"
      ) {
        json(response, 415, { error: "Send a JSON POST request." });
        return;
      }
      if (active >= maxActive) {
        json(response, 429, { error: "Sandbox busy. Try again shortly." });
        return;
      }
      active++;
      try {
        const input = await readJson(request, maxBody);
        const batch = Array.isArray(input);
        const items = batch ? input : [input];
        if (items.length === 0 || items.length > maxBatch) {
          json(
            response,
            400,
            rpcError(null, -32600, "Invalid sandbox batch size."),
          );
          return;
        }
        if (Date.now() - rateStart >= 1000) {
          rateStart = Date.now();
          accepted = 0;
        }
        if (accepted + items.length > ratePerSecond) {
          json(
            response,
            429,
            rpcError(null, -32005, "Sandbox rate limit reached."),
          );
          return;
        }
        accepted += items.length;
        const replies = [];
        const signal = AbortSignal.timeout(12_000);
        for (const item of items) {
          if (!validRequest(item))
            replies.push(rpcError(null, -32600, "Invalid JSON-RPC request."));
          else if (await allowedRequest(item.method, item.params ?? [], scope))
            replies.push(await forward(upstream, item, signal));
          else
            replies.push(
              rpcError(item.id, -32601, "Request is disabled in this sandbox."),
            );
        }
        json(response, 200, batch ? replies : replies[0]);
      } catch {
        if (!response.destroyed)
          json(
            response,
            400,
            rpcError(null, -32700, "Invalid or oversized JSON body."),
          );
      } finally {
        active--;
      }
    },
  );
}

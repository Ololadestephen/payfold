import { expect, it } from "vitest";
import {
  createInvitation,
  proposalFor,
} from "../scripts/invitation-server.mjs";
import { config } from "./localFixture";

const proposal = proposalFor(config, "contributor@team.test", "0.025");
function mailbox(now) {
  const { mail, review } = createInvitation(proposal, now);
  const token = mail.link.split("/").at(-1);
  return { review, token, otp: mail.code };
}

it("requires both the link and mailbox code and consumes only on a decision", () => {
  const { review, token, otp } = mailbox();
  const credentials = { token, otp };
  expect(review({ token, action: "review" })).toBeUndefined();
  expect(review({ otp, action: "accept" })).toBeUndefined();
  expect(review({ ...credentials, action: "review" })).toEqual(proposal);
  expect(review({ ...credentials, action: "review" })).toEqual(proposal);
  expect(review({ ...credentials, action: "accept" })).toEqual(proposal);
  expect(review({ ...credentials, action: "accept" })).toBeUndefined();
});

it("honors expiry and locks after five failed code attempts", () => {
  let time = 1;
  const timed = mailbox(() => time);
  time += 15 * 60 * 1000;
  expect(timed.review({ ...timed, action: "review" })).toBeUndefined();
  const locked = mailbox();
  for (let index = 0; index < 5; index++)
    expect(
      locked.review({ ...locked, otp: "invalid", action: "review" }),
    ).toBeUndefined();
  expect(locked.review({ ...locked, action: "review" })).toBeUndefined();
});

it("burns declined invitations and restricts proposals to local test identities", () => {
  const discarded = mailbox();
  expect(discarded.review({ ...discarded, action: "decline" })).toEqual({
    declined: true,
  });
  expect(discarded.review({ ...discarded, action: "accept" })).toBeUndefined();
  expect(() => proposalFor(config, "contributor@example.com", "1")).toThrow(
    ".test",
  );
  expect(() =>
    proposalFor(config, "contributor@team.test", "0.0000000000000000001"),
  ).toThrow("18 decimals");
  expect(() => proposalFor(config, "contributor@team.test", "0")).toThrow(
    "out of range",
  );
});

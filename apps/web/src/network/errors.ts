import { BaseError } from "viem";

export function explain(error: unknown) {
  if (error instanceof BaseError) return error.shortMessage;
  if (error instanceof Error) return error.message;
  return "The request could not be completed.";
}

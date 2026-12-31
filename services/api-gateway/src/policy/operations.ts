import type { Operation } from "../api/operation";
import { healthOperations } from "../health/operations";
// The contract is packages/contracts/policy/exchange-v1.md with its schemas, because programs in other
// languages hold themselves to it as well.
export const question = {
  id: "askAboutStep",
  method: "POST",
  path: "/policy/v1/questions",
  tag: "Policy",
  summary: "Whether a step may happen",
  access: "principal",
  serviceOnly: true,
  // Every answer to a question is a 200, also a no. Anything else is no answer.
  status: 200,
  raw: true,
  response: { type: "object" },
  errors: ["request.validation_failed", "service.unavailable"],
} as const satisfies Operation;
export const operations = [...healthOperations, question] as const;

import type { Operation } from "../api/operation";
const live = {
  type: "object",
  required: ["status"],
  properties: { status: { const: "ok", type: "string" } },
} as const;
const probe = {
  method: "GET",
  tag: "Health",
  access: "public",
  unmetered: true,
  status: 200,
  response: live,
} as const;
export const liveness = {
  ...probe,
  id: "live",
  path: "/livez",
  summary: "Whether the process answers",
} as const satisfies Operation;
export const health = {
  ...probe,
  id: "health",
  path: "/healthz",
  summary: "The same as /livez",
} as const satisfies Operation;
export const readiness = {
  ...probe,
  id: "ready",
  path: "/readyz",
  summary: "Whether every dependency works",
  description: "A 503 names the dependencies that failed. A degraded one does not fail readiness.",
  response: {
    ...live,
    properties: {
      ...live.properties,
      // Only there when something is degraded.
      degraded: { type: "array", maxItems: 1, items: { type: "string", enum: ["identity"] } },
    },
  },
  errors: ["service.unavailable"],
} as const satisfies Operation;
export const healthOperations = [liveness, health, readiness] as const;

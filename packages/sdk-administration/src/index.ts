// For the staff of the platform only. A customer application must never import this package.
import createClient, { type ClientOptions } from "openapi-fetch";
import type { paths as administrationPaths } from "./generated/administration.v1";
import type { paths as supportPaths } from "./generated/support.v1";
export type * as Administration from "./generated/administration.v1";
export type * as SupportAccess from "./generated/support.v1";
type Options = ClientOptions & { baseUrl: string };
// The administration API. In a browser the session cookie and X-CSRF-Token prove who calls.
export function administration(options: Options) {
  return createClient<administrationPaths>(options);
}
// What a ticket opens. Send it as Authorization: Bearer <ticket>, and keep it in memory only.
export function supportAccess(options: Options) {
  return createClient<supportPaths>(options);
}

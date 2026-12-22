import createClient, { type ClientOptions } from "openapi-fetch";
import type { paths } from "./generated/control-plane.v1";
export type { paths, components, operations } from "./generated/control-plane.v1";
export function controlPlane(options: ClientOptions & { baseUrl: string }) {
  return createClient<paths>(options);
}

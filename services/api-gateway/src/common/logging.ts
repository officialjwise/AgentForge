import pino, { type DestinationStream } from "pino";
import { requests } from "./correlation/context";
export function logger(stream: DestinationStream = process.stdout) {
  return pino(
    {
      base: { service: "api-gateway", version: "0.1.0", redaction_policy_version: "1" },
      // Whatever is written while a request is handled can be traced to it.
      mixin: () => {
        const at = requests.getStore();
        return at ? { request_id: at.request_id, trace_id: at.trace_id } : {};
      },
      timestamp: () => ',"timestamp":"' + new Date().toISOString() + '"',
      redact: {
        paths: [
          "req",
          "res",
          "headers",
          "body",
          "password",
          "secret",
          "token",
          "client_secret",
          "authorization",
          "cookie",
          "*.password",
          "*.token",
          "*.secret",
          "*.client_secret",
        ],
        remove: true,
      },
    },
    stream,
  );
}

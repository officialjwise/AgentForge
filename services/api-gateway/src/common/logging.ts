import pino, { type DestinationStream } from "pino";
export function logger(stream: DestinationStream = process.stdout) {
  return pino(
    {
      base: { service: "api-gateway", version: "0.1.0", redaction_policy_version: "1" },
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

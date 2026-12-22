import { createHmac, timingSafeEqual } from "node:crypto";
import { invalidField } from "./errors/problem";
import type { Config } from "../config/config";
export function cursor(config: Config, scope: string, limit: number) {
  function sign(data: string) {
    return createHmac("sha256", config.cursor)
      .update(JSON.stringify(["tenants.id.asc", scope, limit, data]))
      .digest("base64url");
  }
  return {
    encode(id: string) {
      const data = Buffer.from(JSON.stringify([id, Date.now() + config.cursorTtl * 1000])).toString(
        "base64url",
      );
      return data + "." + sign(data);
    },
    decode(value: string): string {
      const [data = "", sig = "", ...rest] = value.split(".");
      const expected = Buffer.from(sign(data));
      if (
        rest.length ||
        Buffer.byteLength(sig) !== expected.length ||
        !timingSafeEqual(Buffer.from(sig), expected)
      )
        throw invalidField("/cursor");
      const [id, expires] = JSON.parse(Buffer.from(data, "base64url").toString()) as [
        string,
        number,
      ];
      if (expires <= Date.now()) throw invalidField("/cursor");
      return id;
    },
  };
}

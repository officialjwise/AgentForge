import { randomBytes } from "node:crypto";
const digits = "0123456789abcdefghjkmnpqrstvwxyz";
export const suffix = "[0-7][0-9a-hjkmnp-tv-z]{25}";
export function uuid() {
  const b = randomBytes(16);
  b.writeUIntBE(Date.now(), 0, 6);
  b[6] = 0x70 | (b[6]! & 15);
  b[8] = 0x80 | (b[8]! & 63);
  return format(b.toString("hex"));
}
function format(s: string) {
  return [s.slice(0, 8), s.slice(8, 12), s.slice(12, 16), s.slice(16, 20), s.slice(20)].join("-");
}
// Public identifier prefixes (conventions section 5).
export type Prefix =
  | "acc"
  | "aex"
  | "apr"
  | "ask"
  | "atr"
  | "case"
  | "dsr"
  | "env"
  | "evd"
  | "evt"
  | "exp"
  | "fnd"
  | "hov"
  | "inv"
  | "ntc"
  | "org"
  | "pae"
  | "pdc"
  | "prj"
  | "prm"
  | "rcv"
  | "req"
  | "rvw"
  | "ses"
  | "sga"
  | "sid"
  | "stf"
  | "sup"
  | "svc"
  | "team"
  | "tnt"
  | "usr"
  | "vrf";
export function external(prefix: Prefix, id = uuid()) {
  let n = BigInt("0x" + id.replaceAll("-", "")),
    s = "";
  for (let i = 0; i < 26; i++) {
    s = digits[Number(n & 31n)] + s;
    n >>= 5n;
  }
  return prefix + "_" + s;
}
export function internal(prefix: Prefix, id: string) {
  if (!new RegExp("^" + prefix + "_" + suffix + "$", "i").test(id)) return;
  let n = 0n;
  for (const c of id.slice(prefix.length + 1).toLowerCase())
    n = n * 32n + BigInt(digits.indexOf(c));
  const s = n.toString(16).padStart(32, "0");
  if (s[12] === "7" && /[89ab]/.test(s[16]!)) return format(s);
}

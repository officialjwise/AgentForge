// Creates .env from the template, or adds what the template has gained since. `pnpm setup:dev` does
// this and everything else a new machine needs.
import { complete, personal } from "../environment/local.mjs";
const { created, missing } = complete(undefined, undefined, personal());
console.log(
  created ? "Created .env" : missing.length ? "Added to .env:" : ".env is complete",
  created ? "" : missing.join(" "),
);

import { invalid, judging, reason, verify } from "../config/config";
import { listen } from "../serve";
import { createPolicy } from "./app.module";
async function main() {
  if (process.env.TEST_AUTH !== undefined) invalid("TEST_AUTH");
  verify(process.env, "policy");
  const cfg = judging(process.env);
  await listen(await createPolicy(cfg), cfg.port, cfg.shutdown);
}
void main().catch((e) => {
  console.error(reason(e, "The process for decisions did not start"));
  process.exitCode = 1;
});

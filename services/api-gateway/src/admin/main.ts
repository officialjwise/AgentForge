import { administration, invalid, reason, staff, verify } from "../config/config";
import { Signs } from "../health/signs";
import { listen } from "../serve";
import { createAdministration } from "./app.module";
import { Decisions } from "./decisions";
async function main() {
  if (process.env.TEST_AUTH !== undefined) invalid("TEST_AUTH");
  verify(process.env, "admin");
  const cfg = administration(process.env),
    id = staff(process.env);
  const app = await createAdministration(cfg, id);
  await listen(app, id.port, cfg.shutdown);
  await app.get(Signs).start();
  // If it does not work now, it is tried again every minute, and before anything relies on a value.
  await app
    .get(Decisions)
    .announce()
    .catch(() => undefined);
}
void main().catch((e) => {
  console.error(reason(e, "Administration startup failed"));
  process.exitCode = 1;
});

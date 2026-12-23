import { configuration, identity, invalid, reason, verify } from "./config/config";
import { createApp } from "./app.module";
import { Signs } from "./health/signs";
import { listen } from "./serve";
async function main() {
  if (process.env.TEST_AUTH !== undefined) invalid("TEST_AUTH");
  verify(process.env, "api");
  const cfg = configuration(process.env);
  const app = await createApp(cfg, identity(process.env));
  await listen(app, cfg.port, cfg.shutdown);
  await app.get(Signs).start();
}
void main().catch((e) => {
  console.error(reason(e, "Gateway startup failed"));
  process.exitCode = 1;
});

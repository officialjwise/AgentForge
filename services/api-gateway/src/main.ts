import { configuration, identity, invalid } from "./config/config";
import { createApp } from "./app.module";
async function main() {
  if (process.env.TEST_AUTH !== undefined) invalid("TEST_AUTH");
  const cfg = configuration(process.env);
  const app = await createApp(cfg, identity(process.env));
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    const timer = setTimeout(() => process.exit(1), cfg.shutdown);
    timer.unref();
    await app.close();
    clearTimeout(timer);
  }
  for (const s of ["SIGTERM", "SIGINT"]) process.once(s, () => void stop());
  try {
    await app.listen(cfg.port, "127.0.0.1");
  } catch (e) {
    await stop();
    throw e;
  }
}
void main().catch((e) => {
  console.error(
    e instanceof Error && /^Invalid configuration for [A-Z_]+$/.test(e.message)
      ? e.message
      : "Gateway startup failed",
  );
  process.exitCode = 1;
});

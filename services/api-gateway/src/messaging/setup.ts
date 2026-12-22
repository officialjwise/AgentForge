import { Broker } from "./nats";
import { configuration, reason, verify } from "../config/config";
async function setup() {
  verify(process.env, "migrate");
  const broker = new Broker(configuration(process.env, "owner"));
  try {
    await broker.setup();
  } finally {
    await broker.close();
  }
}
void setup().catch((e) => {
  console.error(reason(e, "Stream initialization failed"));
  process.exitCode = 1;
});

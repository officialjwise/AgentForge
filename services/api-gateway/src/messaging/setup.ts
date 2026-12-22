import { Broker } from "./nats";
import { configuration } from "../config/config";
async function setup() {
  const broker = new Broker(configuration(process.env, "owner"));
  try {
    await broker.setup();
  } finally {
    await broker.close();
  }
}
void setup().catch(() => {
  console.error("Stream initialization failed");
  process.exitCode = 1;
});

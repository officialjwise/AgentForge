// Test-only child. Pause with the outbox row locked after a genuine broker ack.
import { pool } from "../../src/db/transaction";
import { Broker } from "../../src/messaging/nats";
import { Relay } from "../../src/outbox/relay";
import { worker, quiet } from "./setup";

async function run() {
  if (process.env.NODE_ENV !== "test" || !process.send) throw Error("Test child only");
  const db = pool(worker);
  const broker = new Broker(worker);
  try {
    const relay = new Relay(
      db,
      worker,
      {
        async publish(event) {
          if (event.event_id !== process.argv[2]) throw Error("Unexpected pending event");
          await broker.publish(event);
          process.send?.(event.event_id);
          // A successful test kills this child here. Bound its life if the parent fails.
          await new Promise<never>((_, reject) =>
            setTimeout(() => reject(Error("Crash harness timeout")), worker.shutdown),
          );
        },
      },
      quiet,
    );
    await relay.step();
    throw Error("Expected to terminate before the publish transaction commits");
  } finally {
    await Promise.all([db.end(), broker.close()]);
  }
}
void run();

import { connect } from "@nats-io/transport-node";
import { jetstream, jetstreamManager, StorageType, DiscardPolicy } from "@nats-io/jetstream";
import type { Config } from "../config/config";
import type { Published } from "../outbox/writer";
export const stream = "AF_EVENTS_V1";
export function subject(stage: string, id: string) {
  return "af." + stage + ".control." + id + ".tenant.created.v1";
}
export class Broker {
  private pending?: ReturnType<typeof connect> | undefined;
  constructor(private config: Config) {}
  async connection() {
    if (!this.pending) {
      const pending = connect({ ...this.config.nats, reconnect: false });
      this.pending = pending;
      const reset = () => {
        if (this.pending === pending) this.pending = undefined;
      };
      void pending.then((nc) => nc.closed().then(reset), reset);
    }
    return this.pending;
  }
  async manager() {
    return jetstreamManager(await this.connection(), { timeout: this.config.timeout });
  }
  async setup() {
    const manager = await this.manager();
    const subjects = [subject(this.config.stage, "*")];
    await manager.streams.add({
      name: stream,
      subjects,
      storage: StorageType.File,
      discard: DiscardPolicy.New,
      max_bytes: this.config.streamBytes,
      duplicate_window: this.config.duplicateWindow * 1e9,
    });
  }
  async ready() {
    const info = await (await this.manager()).streams.info(stream);
    return info.config.subjects?.includes(subject(this.config.stage, "*")) === true;
  }
  async publish(e: Published) {
    const js = jetstream(await this.connection(), { timeout: this.config.timeout });
    const ack = await js.publish(subject(this.config.stage, e.tenant_id), JSON.stringify(e), {
      msgID: e.event_id,
      expect: { streamName: stream },
    });
    if (ack.stream !== stream || !(ack.seq > 0)) throw Error("Invalid acknowledgement");
  }
  async close() {
    const nc = await this.pending?.catch(() => undefined);
    await nc?.close();
  }
}

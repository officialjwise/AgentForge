import { connect } from "@nats-io/transport-node";
import { jetstream, jetstreamManager, StorageType, DiscardPolicy } from "@nats-io/jetstream";
import type { Config } from "../config/config";
import type { Published } from "../outbox/writer";
export const stream = "AF_EVENTS_V1";
// Subject environment tokens follow conventions §4.3 (dev, test, staging, prod). The
// deployment stage keeps its configuration names.
const environments: Readonly<Record<string, string>> = {
  development: "dev",
  test: "test",
  staging: "staging",
  production: "prod",
};
export function environmentToken(stage: string) {
  const token = environments[stage];
  if (!token) throw new Error("unknown stage");
  return token;
}
// Events about a person belong to no tenant and use the token "account".
export function subject(stage: string, id: string | null, type = "tenant.created") {
  return "af." + environmentToken(stage) + ".control." + (id ?? "account") + "." + type + ".v1";
}
export const captured = (stage: string) => "af." + environmentToken(stage) + ".control.*.>";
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
    const wanted = {
      subjects: [captured(this.config.stage)],
      discard: DiscardPolicy.New,
      max_bytes: this.config.streamBytes,
      // A full stream refuses new events, so old ones have to leave by themselves.
      max_age: this.config.streamAge * 1e9,
      duplicate_window: this.config.duplicateWindow * 1e9,
    };
    // An existing stream keeps its messages: only its settings are brought up to date.
    let existing = false;
    for await (const s of manager.streams.list()) existing ||= s.config.name === stream;
    if (existing) await manager.streams.update(stream, wanted);
    else await manager.streams.add({ name: stream, storage: StorageType.File, ...wanted });
  }
  async ready() {
    const info = await (await this.manager()).streams.info(stream);
    return info.config.subjects?.includes(captured(this.config.stage)) === true;
  }
  async publish(e: Published) {
    const js = jetstream(await this.connection(), { timeout: this.config.timeout });
    const ack = await js.publish(
      subject(this.config.stage, e.tenant_id, e.event_type),
      JSON.stringify(e),
      { msgID: e.event_id, expect: { streamName: stream } },
    );
    if (ack.stream !== stream || !(ack.seq > 0)) throw Error("Invalid acknowledgement");
  }
  async close() {
    const nc = await this.pending?.catch(() => undefined);
    await nc?.close();
  }
}

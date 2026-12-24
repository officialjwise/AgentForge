// The issuer's public signing keys. They are kept for a bounded time, and tokens that name an unknown
// key cause at most one fetch per pause, so forged tokens cannot flood the provider.
import {
  createLocalJWKSet,
  errors,
  type JSONWebKeySet,
  type JWSHeaderParameters,
  type LocalJWKSet,
} from "jose";
import { Problem } from "../common/errors/problem";
export const lifetimes = {
  // Fetched again after this.
  fresh: 600_000,
  // During an outage the last keys stay usable for this long.
  usable: 3_600_000,
  pause: 30_000,
  // Without any usable key every token fails, so the next attempt comes sooner.
  retry: 1_000,
} as const;
export class KeySet {
  private keys: LocalJWKSet | undefined;
  private fetched = -Infinity;
  private tried = -Infinity;
  private loading: Promise<boolean> | undefined;
  private searched = -Infinity;
  private searching: Promise<boolean> | undefined;
  constructor(
    private readonly load: () => Promise<JSONWebKeySet>,
    private readonly now: () => number = Date.now,
  ) {}
  readonly find = async (header: JWSHeaderParameters) => {
    if (!header.kid) throw new errors.JWKSNoMatchingKey();
    if (this.age > lifetimes.fresh) await this.refresh();
    if (!this.keys || this.age > lifetimes.usable) throw new Problem("dependency.unavailable");
    try {
      return await this.keys(header);
    } catch (e) {
      if (!(e instanceof errors.JWKSNoMatchingKey) || !(await this.search())) throw e;
      return this.keys(header);
    }
  };
  // Whether the last fetch worked. It fetches when the last attempt is a while ago, so a health
  // check notices an outage before a person does. A fetch that is under way is no failure: whoever
  // asks meanwhile waits for it.
  async healthy() {
    if (this.loading || this.now() - this.tried > lifetimes.pause) await this.refresh();
    return this.fetched >= this.tried;
  }
  // For somebody who wants to sign in, which nobody can while the provider is away. After a failed
  // fetch it tries again at once, so they are not turned away for longer than the outage lasts.
  async reachable() {
    if (this.loading || this.fetched < this.tried) await this.refresh(lifetimes.retry);
    return this.fetched >= this.tried;
  }
  private get age() {
    return this.now() - this.fetched;
  }
  // For a token that names an unknown key. The provider may just have made it: Keycloak creates the
  // key of a new realm when it signs the first token. These fetches have a pause of their own, or a
  // health check a moment ago would keep the new key out.
  private search() {
    if (this.searching) return this.searching;
    if (this.now() - this.searched < lifetimes.pause) return Promise.resolve(false);
    this.searched = this.now();
    // A fetch that is under way may have begun before the key was there.
    this.searching = Promise.resolve(this.loading)
      .then(() => this.refresh(0))
      .finally(() => {
        this.searching = undefined;
      });
    return this.searching;
  }
  private refresh(pause: number = this.age > lifetimes.usable ? lifetimes.retry : lifetimes.pause) {
    if (this.loading) return this.loading;
    if (this.now() - this.tried < pause) return Promise.resolve(false);
    this.tried = this.now();
    this.loading = this.load()
      .then((set) => {
        this.keys = createLocalJWKSet(set);
        this.fetched = this.now();
        return true;
      })
      .catch(() => false)
      .finally(() => {
        this.loading = undefined;
      });
    return this.loading;
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Op } from "../api/http";
import { Problem } from "../common/errors/problem";
import { health, liveness, readiness } from "./operations";
type Checks = Readonly<Record<string, () => Promise<boolean>>>;
async function failing(checks: Checks) {
  const states = await Promise.all(
    Object.entries(checks).map(async ([name, check]) =>
      (await check().catch(() => false)) ? "" : name,
    ),
  );
  return states.filter(Boolean);
}
export class Readiness {
  constructor(
    private readonly required: Checks,
    private readonly useful: Checks = {},
  ) {}
  failed() {
    return failing(this.required);
  }
  degraded() {
    return failing(this.useful) as Promise<"identity"[]>;
  }
}
@Controller()
export class Health {
  constructor(@Inject(Readiness) private checks: Readiness) {}
  @Op(liveness) live() {
    return { status: "ok" } as const;
  }
  @Op(health) health() {
    return this.live();
  }
  @Op(readiness) async ready() {
    const [failed, degraded] = await Promise.all([this.checks.failed(), this.checks.degraded()]);
    if (failed.length) throw new Problem("service.unavailable", undefined, failed);
    return { ...this.live(), ...(degraded.length ? { degraded } : {}) };
  }
}

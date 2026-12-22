import { Controller, Inject } from "@nestjs/common";
import { Op } from "../api/http";
import { Problem } from "../common/errors/problem";
import { health, liveness, readiness } from "./operations";
export class Readiness {
  constructor(private checks: Record<string, () => Promise<boolean>>) {}
  async failed() {
    const states = await Promise.all(
      Object.entries(this.checks).map(async ([name, check]) =>
        (await check().catch(() => false)) ? "" : name,
      ),
    );
    return states.filter(Boolean);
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
    const failed = await this.checks.failed();
    if (failed.length) throw new Problem("service.unavailable", undefined, failed);
    return this.live();
  }
}

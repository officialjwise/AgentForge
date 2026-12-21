import { Controller, Get, Inject } from "@nestjs/common";
import { Problem } from "../common/errors/problem";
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
  @Get(["healthz", "livez"]) live() {
    return { status: "ok" };
  }
  @Get("readyz") async ready() {
    const failed = await this.checks.failed();
    if (failed.length) throw new Problem("service.unavailable", undefined, failed);
    return this.live();
  }
}

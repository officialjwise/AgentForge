import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { OverviewService } from "./overview.service";
@Controller()
export class OverviewController {
  constructor(@Inject(OverviewService) private readonly service: OverviewService) {}
  @Op(operations.getOverview)
  overview(@Input() call: Call<typeof operations.getOverview>) {
    return this.service.overview(call);
  }
  @Op(operations.listServices)
  services(@Input() call: Call<typeof operations.listServices>) {
    return this.service.services(call);
  }
  @Op(operations.listControls)
  controls(@Input() call: Call<typeof operations.listControls>) {
    return this.service.protective(call);
  }
  @Op(operations.getEvidenceHealth)
  evidence(@Input() call: Call<typeof operations.getEvidenceHealth>) {
    return this.service.evidence(call);
  }
}

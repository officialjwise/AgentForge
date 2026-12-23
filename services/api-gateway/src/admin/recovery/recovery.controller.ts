import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { RecoveryService } from "./recovery.service";
@Controller()
export class RecoveryController {
  constructor(@Inject(RecoveryService) private readonly service: RecoveryService) {}
  @Op(operations.getReadiness)
  readiness(@Input() call: Call<typeof operations.getReadiness>) {
    return this.service.readiness(call);
  }
  @Op(operations.listRecoveries)
  list(@Input() call: Call<typeof operations.listRecoveries>) {
    return this.service.list(call);
  }
  @Op(operations.cancelRecovery)
  cancel(@Input() call: Call<typeof operations.cancelRecovery>) {
    return this.service.cancel(call);
  }
}

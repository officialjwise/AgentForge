import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Handovers } from "./handovers.service";
import * as operations from "./operations";
@Controller()
export class HandoversController {
  constructor(@Inject(Handovers) private readonly handovers: Handovers) {}
  @Op(operations.listHistoricalCases)
  list(@Input() call: Call<typeof operations.listHistoricalCases>) {
    return this.handovers.list(call);
  }
  @Op(operations.requestCaseHandover)
  request(@Input() call: Call<typeof operations.requestCaseHandover>) {
    return this.handovers.request(call);
  }
  @Op(operations.requestCaseRecovery)
  recover(@Input() call: Call<typeof operations.requestCaseRecovery>) {
    return this.handovers.recover(call);
  }
  @Op(operations.approveCaseHandover)
  approve(@Input() call: Call<typeof operations.approveCaseHandover>) {
    return this.handovers.approve(call);
  }
  @Op(operations.rejectCaseHandover)
  reject(@Input() call: Call<typeof operations.rejectCaseHandover>) {
    return this.handovers.reject(call);
  }
}

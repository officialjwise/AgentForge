import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Approvals } from "./approvals.service";
import * as operations from "./operations";
@Controller()
export class ApprovalsController {
  constructor(@Inject(Approvals) private readonly approvals: Approvals) {}
  @Op(operations.listStepApprovals)
  list(@Input() call: Call<typeof operations.listStepApprovals>) {
    return this.approvals.list(call);
  }
  @Op(operations.getStepApproval)
  get(@Input() call: Call<typeof operations.getStepApproval>) {
    return this.approvals.get(call);
  }
  @Op(operations.agreeToStep)
  agree(@Input() call: Call<typeof operations.agreeToStep>) {
    return this.approvals.agree(call);
  }
  @Op(operations.refuseStep)
  refuse(@Input() call: Call<typeof operations.refuseStep>) {
    return this.approvals.refuse(call);
  }
  @Op(operations.withdrawApproval)
  withdraw(@Input() call: Call<typeof operations.withdrawApproval>) {
    return this.approvals.withdraw(call);
  }
}

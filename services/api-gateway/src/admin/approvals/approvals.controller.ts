import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { ApprovalsService } from "./approvals.service";
import * as operations from "./operations";
@Controller()
export class ApprovalsController {
  constructor(@Inject(ApprovalsService) private readonly service: ApprovalsService) {}
  @Op(operations.listApprovals)
  list(@Input() call: Call<typeof operations.listApprovals>) {
    return this.service.list(call);
  }
  @Op(operations.getApproval)
  read(@Input() call: Call<typeof operations.getApproval>) {
    return this.service.read(call);
  }
  @Op(operations.approve)
  approve(@Input() call: Call<typeof operations.approve>) {
    return this.service.approve(call);
  }
  @Op(operations.reject)
  reject(@Input() call: Call<typeof operations.reject>) {
    return this.service.reject(call);
  }
  @Op(operations.cancel)
  cancel(@Input() call: Call<typeof operations.cancel>) {
    return this.service.cancel(call);
  }
  @Op(operations.listReviews)
  reviews(@Input() call: Call<typeof operations.listReviews>) {
    return this.service.reviews(call);
  }
  @Op(operations.completeReview)
  complete(@Input() call: Call<typeof operations.completeReview>) {
    return this.service.complete(call);
  }
  @Op(operations.reviewAccess)
  access(@Input() call: Call<typeof operations.reviewAccess>) {
    return this.service.access(call);
  }
}

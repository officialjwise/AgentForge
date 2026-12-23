import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { StaffService } from "./staff.service";
@Controller()
export class StaffController {
  constructor(@Inject(StaffService) private readonly service: StaffService) {}
  @Op(operations.listStaff)
  list(@Input() call: Call<typeof operations.listStaff>) {
    return this.service.list(call);
  }
  @Op(operations.inviteStaff)
  invite(@Input() call: Call<typeof operations.inviteStaff>) {
    return this.service.invite(call);
  }
  @Op(operations.getStaff)
  read(@Input() call: Call<typeof operations.getStaff>) {
    return this.service.read(call);
  }
  @Op(operations.grantRole)
  grant(@Input() call: Call<typeof operations.grantRole>) {
    return this.service.grant(call);
  }
  @Op(operations.revokeRole)
  revoke(@Input() call: Call<typeof operations.revokeRole>) {
    return this.service.revoke(call);
  }
  @Op(operations.suspendStaff)
  suspend(@Input() call: Call<typeof operations.suspendStaff>) {
    return this.service.suspend(call);
  }
  @Op(operations.reinstateStaff)
  reinstate(@Input() call: Call<typeof operations.reinstateStaff>) {
    return this.service.reinstate(call);
  }
  @Op(operations.revokeStaffSessions)
  endSessions(@Input() call: Call<typeof operations.revokeStaffSessions>) {
    return this.service.endSessions(call);
  }
  @Op(operations.resetAuthenticators)
  resetAuthenticators(@Input() call: Call<typeof operations.resetAuthenticators>) {
    return this.service.resetAuthenticators(call);
  }
  @Op(operations.listMyAuthenticators)
  mine(@Input() call: Call<typeof operations.listMyAuthenticators>) {
    return this.service.mine(call);
  }
  @Op(operations.removeMyAuthenticator)
  removeMine(@Input() call: Call<typeof operations.removeMyAuthenticator>) {
    return this.service.removeMine(call);
  }
}

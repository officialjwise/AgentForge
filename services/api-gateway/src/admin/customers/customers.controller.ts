import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { CustomersService } from "./customers.service";
import * as operations from "./operations";
@Controller()
export class CustomersController {
  constructor(@Inject(CustomersService) private readonly service: CustomersService) {}
  @Op(operations.listOrganizations)
  organizations(@Input() call: Call<typeof operations.listOrganizations>) {
    return this.service.organizations(call);
  }
  @Op(operations.getOrganization)
  organization(@Input() call: Call<typeof operations.getOrganization>) {
    return this.service.organization(call);
  }
  @Op(operations.getDiagnostics)
  diagnostics(@Input() call: Call<typeof operations.getDiagnostics>) {
    return this.service.diagnostics(call);
  }
  @Op(operations.suspendOrganization)
  suspend(@Input() call: Call<typeof operations.suspendOrganization>) {
    return this.service.suspend(call);
  }
  @Op(operations.reinstateOrganization)
  reinstate(@Input() call: Call<typeof operations.reinstateOrganization>) {
    return this.service.reinstate(call);
  }
  @Op(operations.listUsers)
  users(@Input() call: Call<typeof operations.listUsers>) {
    return this.service.users(call);
  }
  @Op(operations.getUser)
  user(@Input() call: Call<typeof operations.getUser>) {
    return this.service.user(call);
  }
  @Op(operations.disableUser)
  disable(@Input() call: Call<typeof operations.disableUser>) {
    return this.service.disable(call);
  }
  @Op(operations.reinstateUser)
  enable(@Input() call: Call<typeof operations.reinstateUser>) {
    return this.service.enable(call);
  }
  @Op(operations.revokeUserSessions)
  endSessions(@Input() call: Call<typeof operations.revokeUserSessions>) {
    return this.service.endSessions(call);
  }
  @Op(operations.resetUserMfa)
  resetMfa(@Input() call: Call<typeof operations.resetUserMfa>) {
    return this.service.resetMfa(call);
  }
  @Op(operations.listDataRequests)
  dataRequests(@Input() call: Call<typeof operations.listDataRequests>) {
    return this.service.dataRequests(call);
  }
  @Op(operations.openDataRequest)
  openDataRequest(@Input() call: Call<typeof operations.openDataRequest>) {
    return this.service.openDataRequest(call);
  }
}

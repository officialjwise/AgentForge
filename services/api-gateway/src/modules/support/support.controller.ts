import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { SupportAccess } from "./support.service";
@Controller()
export class SupportAccessController {
  constructor(@Inject(SupportAccess) private readonly support: SupportAccess) {}
  @Op(operations.listOrganizationSupportAccess)
  list(@Input() call: Call<typeof operations.listOrganizationSupportAccess>) {
    return this.support.list(call);
  }
  @Op(operations.grantSupportAccess)
  grant(@Input() call: Call<typeof operations.grantSupportAccess>) {
    return this.support.grant(call);
  }
  @Op(operations.declineSupportAccess)
  decline(@Input() call: Call<typeof operations.declineSupportAccess>) {
    return this.support.decline(call);
  }
  @Op(operations.revokeSupportAccess)
  revoke(@Input() call: Call<typeof operations.revokeSupportAccess>) {
    return this.support.revoke(call);
  }
}

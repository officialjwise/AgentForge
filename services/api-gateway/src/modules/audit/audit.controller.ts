import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Audit } from "./audit.service";
import * as operations from "./operations";
@Controller()
export class AuditController {
  constructor(@Inject(Audit) private readonly audit: Audit) {}
  @Op(operations.listAuditEvents)
  list(@Input() call: Call<typeof operations.listAuditEvents>) {
    return this.audit.list(call);
  }
  @Op(operations.verifyAuditEvents)
  verify(@Input() call: Call<typeof operations.verifyAuditEvents>) {
    return this.audit.verify(call);
  }
}

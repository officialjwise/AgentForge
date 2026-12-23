import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Exports } from "./exports.service";
import * as operations from "./operations";
@Controller()
export class ExportsController {
  constructor(@Inject(Exports) private readonly exports: Exports) {}
  @Op(operations.requestExport)
  request(@Input() call: Call<typeof operations.requestExport>) {
    return this.exports.request(call);
  }
  @Op(operations.listExports)
  list(@Input() call: Call<typeof operations.listExports>) {
    return this.exports.list(call);
  }
  @Op(operations.getExport)
  get(@Input() call: Call<typeof operations.getExport>) {
    return this.exports.get(call);
  }
  @Op(operations.approveExport)
  approve(@Input() call: Call<typeof operations.approveExport>) {
    return this.exports.approve(call);
  }
  @Op(operations.rejectExport)
  reject(@Input() call: Call<typeof operations.rejectExport>) {
    return this.exports.reject(call);
  }
  @Op(operations.cancelExport)
  cancel(@Input() call: Call<typeof operations.cancelExport>) {
    return this.exports.cancel(call);
  }
}

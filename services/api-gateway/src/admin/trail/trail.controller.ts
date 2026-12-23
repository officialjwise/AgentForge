import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { TrailService } from "./trail.service";
@Controller()
export class TrailController {
  constructor(@Inject(TrailService) private readonly service: TrailService) {}
  @Op(operations.listEntries)
  list(@Input() call: Call<typeof operations.listEntries>) {
    return this.service.list(call);
  }
  @Op(operations.getEntry)
  read(@Input() call: Call<typeof operations.getEntry>) {
    return this.service.read(call);
  }
  @Op(operations.verifyTrail)
  verify(@Input() call: Call<typeof operations.verifyTrail>) {
    return this.service.verify(call);
  }
  @Op(operations.requestExport)
  request(@Input() call: Call<typeof operations.requestExport>) {
    return this.service.request(call);
  }
  @Op(operations.listExports)
  exports(@Input() call: Call<typeof operations.listExports>) {
    return this.service.exports(call);
  }
  @Op(operations.downloadExport)
  download(@Input() call: Call<typeof operations.downloadExport>) {
    return this.service.download(call);
  }
  @Op(operations.listFindings)
  findings(@Input() call: Call<typeof operations.listFindings>) {
    return this.service.findings(call);
  }
  @Op(operations.closeFinding)
  close(@Input() call: Call<typeof operations.closeFinding>) {
    return this.service.close(call);
  }
}

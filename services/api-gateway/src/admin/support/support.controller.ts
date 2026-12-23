import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { SupportService } from "./support.service";
@Controller()
export class SupportController {
  constructor(@Inject(SupportService) private readonly service: SupportService) {}
  @Op(operations.listAccess)
  list(@Input() call: Call<typeof operations.listAccess>) {
    return this.service.list(call);
  }
  @Op(operations.getAccess)
  read(@Input() call: Call<typeof operations.getAccess>) {
    return this.service.read(call);
  }
  @Op(operations.requestAccess)
  request(@Input() call: Call<typeof operations.requestAccess>) {
    return this.service.request(call);
  }
  @Op(operations.issueTicket)
  ticket(@Input() call: Call<typeof operations.issueTicket>) {
    return this.service.ticket(call);
  }
  @Op(operations.endAccess)
  end(@Input() call: Call<typeof operations.endAccess>) {
    return this.service.end(call);
  }
  @Op(operations.requestEmergency)
  emergency(@Input() call: Call<typeof operations.requestEmergency>) {
    return this.service.emergency(call);
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Notices } from "./notices";
import { listNotices } from "./operations";
@Controller()
export class NoticesController {
  constructor(@Inject(Notices) private readonly notices: Notices) {}
  @Op(listNotices)
  list(@Input() call: Call<typeof listNotices>) {
    return this.notices.list(call);
  }
}

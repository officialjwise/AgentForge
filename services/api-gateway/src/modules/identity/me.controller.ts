import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Me } from "./me.service";
@Controller()
export class MeController {
  constructor(@Inject(Me) private readonly me: Me) {}
  @Op(operations.getMe)
  get(@Input() call: Call<typeof operations.getMe>) {
    return this.me.get(call);
  }
  @Op(operations.updateMe)
  update(@Input() call: Call<typeof operations.updateMe>) {
    return this.me.update(call);
  }
  @Op(operations.listMySessions)
  sessions(@Input() call: Call<typeof operations.listMySessions>) {
    return this.me.list(call);
  }
  @Op(operations.endMySession)
  end(@Input() call: Call<typeof operations.endMySession>) {
    return this.me.end(call);
  }
  @Op(operations.endOtherSessions)
  endOthers(@Input() call: Call<typeof operations.endOtherSessions>) {
    return this.me.endOthers(call);
  }
}

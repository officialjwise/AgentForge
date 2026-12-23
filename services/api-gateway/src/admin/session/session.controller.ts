import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { StaffSession } from "./session.service";
@Controller()
export class StaffSessionController {
  constructor(@Inject(StaffSession) private readonly service: StaffSession) {}
  @Op(operations.startSignIn)
  start(@Input() call: Call<typeof operations.startSignIn>) {
    return this.service.start(call);
  }
  @Op(operations.finishSignIn)
  finish(@Input() call: Call<typeof operations.finishSignIn>) {
    return this.service.finish(call);
  }
  @Op(operations.getSession)
  session(@Input() call: Call<typeof operations.getSession>) {
    return this.service.session(call);
  }
  @Op(operations.receiveLogout)
  notified(@Input() call: Call<typeof operations.receiveLogout>) {
    return this.service.notified(call);
  }
  @Op(operations.signOut)
  leave(@Input() call: Call<typeof operations.signOut>) {
    return this.service.leave(call);
  }
  @Op(operations.getMe)
  me(@Input() call: Call<typeof operations.getMe>) {
    return this.service.me(call);
  }
  @Op(operations.listMySessions)
  list(@Input() call: Call<typeof operations.listMySessions>) {
    return this.service.list(call);
  }
  @Op(operations.endMySession)
  end(@Input() call: Call<typeof operations.endMySession>) {
    return this.service.end(call);
  }
}

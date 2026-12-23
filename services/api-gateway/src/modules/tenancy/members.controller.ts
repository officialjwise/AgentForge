import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Members } from "./members.service";
@Controller()
export class MembersController {
  constructor(@Inject(Members) private readonly members: Members) {}
  @Op(operations.listMembers)
  list(@Input() call: Call<typeof operations.listMembers>) {
    return this.members.list(call);
  }
  @Op(operations.getMember)
  get(@Input() call: Call<typeof operations.getMember>) {
    return this.members.get(call);
  }
  @Op(operations.updateMember)
  update(@Input() call: Call<typeof operations.updateMember>) {
    return this.members.update(call);
  }
  @Op(operations.removeMember)
  remove(@Input() call: Call<typeof operations.removeMember>) {
    return this.members.remove(call);
  }
  @Op(operations.leaveOrganization)
  leave(@Input() call: Call<typeof operations.leaveOrganization>) {
    return this.members.leave(call);
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Invitations } from "./invitations.service";
@Controller()
export class InvitationsController {
  constructor(@Inject(Invitations) private readonly invitations: Invitations) {}
  @Op(operations.listInvitations)
  list(@Input() call: Call<typeof operations.listInvitations>) {
    return this.invitations.list(call);
  }
  @Op(operations.createInvitation)
  create(@Input() call: Call<typeof operations.createInvitation>) {
    return this.invitations.create(call);
  }
  @Op(operations.resendInvitation)
  resend(@Input() call: Call<typeof operations.resendInvitation>) {
    return this.invitations.resend(call);
  }
  @Op(operations.revokeInvitation)
  revoke(@Input() call: Call<typeof operations.revokeInvitation>) {
    return this.invitations.revoke(call);
  }
  @Op(operations.lookupInvitation)
  lookup(@Input() call: Call<typeof operations.lookupInvitation>) {
    return this.invitations.lookup(call);
  }
  @Op(operations.pendingInvitation)
  pending(@Input() call: Call<typeof operations.pendingInvitation>) {
    return this.invitations.pending(call);
  }
  @Op(operations.listMyInvitations)
  mine(@Input() call: Call<typeof operations.listMyInvitations>) {
    return this.invitations.mine(call);
  }
  @Op(operations.acceptInvitation)
  accept(@Input() call: Call<typeof operations.acceptInvitation>) {
    return this.invitations.accept(call);
  }
  @Op(operations.declineInvitation)
  decline(@Input() call: Call<typeof operations.declineInvitation>) {
    return this.invitations.decline(call);
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { SignIn } from "./signin.service";
@Controller()
export class SignInController {
  constructor(@Inject(SignIn) private readonly signIn: SignIn) {}
  @Op(operations.startSignIn)
  start(@Input() call: Call<typeof operations.startSignIn>) {
    return this.signIn.start(call);
  }
  @Op(operations.finishSignIn)
  finish(@Input() call: Call<typeof operations.finishSignIn>) {
    return this.signIn.finish(call);
  }
  @Op(operations.listSignInMethods)
  methods() {
    return this.signIn.methods();
  }
  @Op(operations.getSession)
  session(@Input() call: Call<typeof operations.getSession>) {
    return this.signIn.session(call);
  }
  @Op(operations.receiveLogout)
  notified(@Input() call: Call<typeof operations.receiveLogout>) {
    return this.signIn.notified(call);
  }
  @Op(operations.signOut)
  leave(@Input() call: Call<typeof operations.signOut>) {
    return this.signIn.leave(call);
  }
}

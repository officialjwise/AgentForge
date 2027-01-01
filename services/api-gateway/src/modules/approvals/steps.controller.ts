import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Steps } from "./steps.service";
@Controller()
export class StepsController {
  constructor(@Inject(Steps) private readonly steps: Steps) {}
  @Op(operations.askForStep)
  ask(@Input() call: Call<typeof operations.askForStep>) {
    return this.steps.ask(call);
  }
  @Op(operations.askForFolder)
  askForFolder(@Input() call: Call<typeof operations.askForFolder>) {
    return this.steps.askForFolder(call);
  }
}

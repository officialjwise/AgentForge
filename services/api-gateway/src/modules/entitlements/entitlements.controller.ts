import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Entitlements } from "./entitlements.service";
import * as operations from "./operations";
@Controller()
export class EntitlementsController {
  constructor(@Inject(Entitlements) private readonly entitlements: Entitlements) {}
  @Op(operations.getEntitlements)
  get(@Input() call: Call<typeof operations.getEntitlements>) {
    return this.entitlements.get(call);
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Tenants } from "./tenants.service";
@Controller()
export class TenantsController {
  constructor(@Inject(Tenants) private readonly tenants: Tenants) {}
  @Op(operations.listTenants)
  list(@Input() call: Call<typeof operations.listTenants>) {
    return this.tenants.list(call);
  }
  @Op(operations.createTenant)
  create(@Input() call: Call<typeof operations.createTenant>) {
    return this.tenants.create(call);
  }
  @Op(operations.getTenant)
  get(@Input() call: Call<typeof operations.getTenant>) {
    return this.tenants.get(call);
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Organizations } from "./organizations.service";
@Controller()
export class OrganizationsController {
  constructor(@Inject(Organizations) private readonly organizations: Organizations) {}
  @Op(operations.listMyOrganizations)
  mine(@Input() call: Call<typeof operations.listMyOrganizations>) {
    return this.organizations.mine(call);
  }
  @Op(operations.createOrganization)
  create(@Input() call: Call<typeof operations.createOrganization>) {
    return this.organizations.create(call);
  }
  @Op(operations.ensurePersonalWorkspace)
  personal(@Input() call: Call<typeof operations.ensurePersonalWorkspace>) {
    return this.organizations.personal(call);
  }
  @Op(operations.getOrganization)
  get(@Input() call: Call<typeof operations.getOrganization>) {
    return this.organizations.get(call);
  }
  @Op(operations.updateOrganization)
  update(@Input() call: Call<typeof operations.updateOrganization>) {
    return this.organizations.update(call);
  }
  @Op(operations.convertOrganization)
  convert(@Input() call: Call<typeof operations.convertOrganization>) {
    return this.organizations.convert(call);
  }
}

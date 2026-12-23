import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Delegated } from "./delegated.service";
import * as operations from "./operations";
@Controller()
export class DelegatedController {
  constructor(@Inject(Delegated) private readonly delegated: Delegated) {}
  @Op(operations.getDelegatedAccess)
  access(@Input() call: Call<typeof operations.getDelegatedAccess>) {
    return this.delegated.access(call);
  }
  @Op(operations.getDelegatedOrganization)
  organization(@Input() call: Call<typeof operations.getDelegatedOrganization>) {
    return this.delegated.organization(call);
  }
  @Op(operations.listDelegatedTeams)
  teams(@Input() call: Call<typeof operations.listDelegatedTeams>) {
    return this.delegated.teams(call);
  }
  @Op(operations.listDelegatedProjects)
  projects(@Input() call: Call<typeof operations.listDelegatedProjects>) {
    return this.delegated.projects(call);
  }
  @Op(operations.getDelegatedProject)
  project(@Input() call: Call<typeof operations.getDelegatedProject>) {
    return this.delegated.project(call);
  }
}

import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Projects } from "./projects.service";
@Controller()
export class ProjectsController {
  constructor(@Inject(Projects) private readonly projects: Projects) {}
  @Op(operations.listProjects)
  list(@Input() call: Call<typeof operations.listProjects>) {
    return this.projects.list(call);
  }
  @Op(operations.createProject)
  create(@Input() call: Call<typeof operations.createProject>) {
    return this.projects.create(call);
  }
  @Op(operations.getProject)
  get(@Input() call: Call<typeof operations.getProject>) {
    return this.projects.get(call);
  }
  @Op(operations.updateProject)
  update(@Input() call: Call<typeof operations.updateProject>) {
    return this.projects.update(call);
  }
  @Op(operations.archiveProject)
  archive(@Input() call: Call<typeof operations.archiveProject>) {
    return this.projects.archive(call);
  }
  @Op(operations.restoreProject)
  restore(@Input() call: Call<typeof operations.restoreProject>) {
    return this.projects.restore(call);
  }
  @Op(operations.listProjectMembers)
  members(@Input() call: Call<typeof operations.listProjectMembers>) {
    return this.projects.members(call);
  }
  @Op(operations.setProjectMember)
  setMember(@Input() call: Call<typeof operations.setProjectMember>) {
    return this.projects.setMember(call);
  }
  @Op(operations.removeProjectMember)
  removeMember(@Input() call: Call<typeof operations.removeProjectMember>) {
    return this.projects.removeMember(call);
  }
  @Op(operations.listEnvironments)
  environments(@Input() call: Call<typeof operations.listEnvironments>) {
    return this.projects.environments(call);
  }
  @Op(operations.createEnvironment)
  createEnvironment(@Input() call: Call<typeof operations.createEnvironment>) {
    return this.projects.createEnvironment(call);
  }
  @Op(operations.updateEnvironment)
  updateEnvironment(@Input() call: Call<typeof operations.updateEnvironment>) {
    return this.projects.updateEnvironment(call);
  }
  @Op(operations.deleteEnvironment)
  deleteEnvironment(@Input() call: Call<typeof operations.deleteEnvironment>) {
    return this.projects.deleteEnvironment(call);
  }
}

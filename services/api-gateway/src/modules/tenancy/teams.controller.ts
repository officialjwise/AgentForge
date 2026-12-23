import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Teams } from "./teams.service";
@Controller()
export class TeamsController {
  constructor(@Inject(Teams) private readonly teams: Teams) {}
  @Op(operations.listTeams)
  list(@Input() call: Call<typeof operations.listTeams>) {
    return this.teams.list(call);
  }
  @Op(operations.createTeam)
  create(@Input() call: Call<typeof operations.createTeam>) {
    return this.teams.create(call);
  }
  @Op(operations.getTeam)
  get(@Input() call: Call<typeof operations.getTeam>) {
    return this.teams.get(call);
  }
  @Op(operations.updateTeam)
  update(@Input() call: Call<typeof operations.updateTeam>) {
    return this.teams.update(call);
  }
  @Op(operations.deleteTeam)
  remove(@Input() call: Call<typeof operations.deleteTeam>) {
    return this.teams.remove(call);
  }
  @Op(operations.listTeamMembers)
  members(@Input() call: Call<typeof operations.listTeamMembers>) {
    return this.teams.members(call);
  }
  @Op(operations.addTeamMember)
  add(@Input() call: Call<typeof operations.addTeamMember>) {
    return this.teams.add(call);
  }
  @Op(operations.removeTeamMember)
  drop(@Input() call: Call<typeof operations.removeTeamMember>) {
    return this.teams.drop(call);
  }
}

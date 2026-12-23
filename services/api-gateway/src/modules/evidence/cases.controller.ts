import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Cases } from "./cases.service";
import * as operations from "./operations";
@Controller()
export class CasesController {
  constructor(@Inject(Cases) private readonly cases: Cases) {}
  @Op(operations.createCase)
  create(@Input() call: Call<typeof operations.createCase>) {
    return this.cases.create(call);
  }
  @Op(operations.listCases)
  list(@Input() call: Call<typeof operations.listCases>) {
    return this.cases.list(call);
  }
  @Op(operations.getCase)
  get(@Input() call: Call<typeof operations.getCase>) {
    return this.cases.get(call);
  }
  @Op(operations.updateCase)
  update(@Input() call: Call<typeof operations.updateCase>) {
    return this.cases.update(call);
  }
  @Op(operations.closeCase)
  close(@Input() call: Call<typeof operations.closeCase>) {
    return this.cases.close(call);
  }
  @Op(operations.reopenCase)
  reopen(@Input() call: Call<typeof operations.reopenCase>) {
    return this.cases.reopen(call);
  }
  @Op(operations.changeCaseScope)
  changeScope(@Input() call: Call<typeof operations.changeCaseScope>) {
    return this.cases.changeScope(call);
  }
  @Op(operations.listCaseScopeRevisions)
  scopes(@Input() call: Call<typeof operations.listCaseScopeRevisions>) {
    return this.cases.scopes(call);
  }
  @Op(operations.listCaseMembers)
  members(@Input() call: Call<typeof operations.listCaseMembers>) {
    return this.cases.members(call);
  }
  @Op(operations.setCaseMember)
  setMember(@Input() call: Call<typeof operations.setCaseMember>) {
    return this.cases.setMember(call);
  }
  @Op(operations.removeCaseMember)
  removeMember(@Input() call: Call<typeof operations.removeCaseMember>) {
    return this.cases.removeMember(call);
  }
}

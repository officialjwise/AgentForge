import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { Evidence } from "./evidence.service";
import * as operations from "./operations";
@Controller()
export class EvidenceController {
  constructor(@Inject(Evidence) private readonly evidence: Evidence) {}
  @Op(operations.listEvidence)
  list(@Input() call: Call<typeof operations.listEvidence>) {
    return this.evidence.list(call);
  }
  @Op(operations.getEvidence)
  get(@Input() call: Call<typeof operations.getEvidence>) {
    return this.evidence.get(call);
  }
  @Op(operations.getRawEvidence)
  raw(@Input() call: Call<typeof operations.getRawEvidence>) {
    return this.evidence.raw(call);
  }
  @Op(operations.listTimeline)
  timeline(@Input() call: Call<typeof operations.listTimeline>) {
    return this.evidence.timeline(call);
  }
  @Op(operations.listCustody)
  custody(@Input() call: Call<typeof operations.listCustody>) {
    return this.evidence.custody(call);
  }
  @Op(operations.requestVerification)
  verify(@Input() call: Call<typeof operations.requestVerification>) {
    return this.evidence.verify(call);
  }
  @Op(operations.listVerifications)
  verifications(@Input() call: Call<typeof operations.listVerifications>) {
    return this.evidence.verifications(call);
  }
  @Op(operations.getVerification)
  verification(@Input() call: Call<typeof operations.getVerification>) {
    return this.evidence.verification(call);
  }
}

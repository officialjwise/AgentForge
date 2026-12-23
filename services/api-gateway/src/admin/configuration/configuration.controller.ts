import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import { ConfigurationService } from "./configuration.service";
import * as operations from "./operations";
@Controller()
export class ConfigurationController {
  constructor(@Inject(ConfigurationService) private readonly service: ConfigurationService) {}
  @Op(operations.listSettings)
  list(@Input() call: Call<typeof operations.listSettings>) {
    return this.service.list(call);
  }
  @Op(operations.compareSettings)
  compare(@Input() call: Call<typeof operations.compareSettings>) {
    return this.service.compare(call);
  }
  @Op(operations.getSetting)
  read(@Input() call: Call<typeof operations.getSetting>) {
    return this.service.read(call);
  }
  @Op(operations.listRevisions)
  revisions(@Input() call: Call<typeof operations.listRevisions>) {
    return this.service.revisions(call);
  }
  @Op(operations.previewSetting)
  preview(@Input() call: Call<typeof operations.previewSetting>) {
    return this.service.preview(call);
  }
  @Op(operations.changeSetting)
  change(@Input() call: Call<typeof operations.changeSetting>) {
    return this.service.change(call);
  }
  @Op(operations.rollBackSetting)
  rollBack(@Input() call: Call<typeof operations.rollBackSetting>) {
    return this.service.rollBack(call);
  }
  @Op(operations.listNotices)
  notices(@Input() call: Call<typeof operations.listNotices>) {
    return this.service.notices(call);
  }
  @Op(operations.publishNotice)
  publish(@Input() call: Call<typeof operations.publishNotice>) {
    return this.service.publish(call);
  }
  @Op(operations.withdrawNotice)
  withdraw(@Input() call: Call<typeof operations.withdrawNotice>) {
    return this.service.withdraw(call);
  }
}

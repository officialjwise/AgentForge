import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { Settings } from "./settings.service";
@Controller()
export class SettingsController {
  constructor(@Inject(Settings) private readonly settings: Settings) {}
  @Op(operations.listSettings)
  list(@Input() call: Call<typeof operations.listSettings>) {
    return this.settings.list(call);
  }
  @Op(operations.changeSetting)
  change(@Input() call: Call<typeof operations.changeSetting>) {
    return this.settings.change(call);
  }
  @Op(operations.listSettingChanges)
  changes(@Input() call: Call<typeof operations.listSettingChanges>) {
    return this.settings.changes(call);
  }
}

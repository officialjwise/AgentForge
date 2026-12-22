import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../../api/http";
import * as operations from "./operations";
import { ServiceIdentities } from "./service-identities.service";
@Controller()
export class ServiceIdentitiesController {
  constructor(@Inject(ServiceIdentities) private readonly services: ServiceIdentities) {}
  @Op(operations.listServiceIdentities)
  list(@Input() call: Call<typeof operations.listServiceIdentities>) {
    return this.services.list(call);
  }
  @Op(operations.createServiceIdentity)
  create(@Input() call: Call<typeof operations.createServiceIdentity>) {
    return this.services.create(call);
  }
  @Op(operations.getServiceIdentity)
  get(@Input() call: Call<typeof operations.getServiceIdentity>) {
    return this.services.get(call);
  }
  @Op(operations.updateServiceIdentity)
  update(@Input() call: Call<typeof operations.updateServiceIdentity>) {
    return this.services.update(call);
  }
  @Op(operations.rotateServiceIdentity)
  rotate(@Input() call: Call<typeof operations.rotateServiceIdentity>) {
    return this.services.rotate(call);
  }
  @Op(operations.disableServiceIdentity)
  disable(@Input() call: Call<typeof operations.disableServiceIdentity>) {
    return this.services.disable(call);
  }
}

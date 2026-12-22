import type { FastifyRequest } from "fastify";
import { Problem } from "./errors/problem";
import { Injectable, Inject, type ExecutionContext } from "@nestjs/common";
export type Principal = { id: string; tenants: readonly string[]; provision: boolean };
declare module "fastify" {
  interface FastifyRequest {
    principal: Principal;
  }
}
export abstract class Authenticator {
  abstract authenticate(request: FastifyRequest): Promise<Principal | undefined>;
}
@Injectable()
export class Guard {
  constructor(@Inject(Authenticator) private readonly auth: Authenticator) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<FastifyRequest>();
    const user = await this.auth.authenticate(req);
    if (!user) throw new Problem("auth.unauthenticated");
    req.principal = user;
    return true;
  }
}

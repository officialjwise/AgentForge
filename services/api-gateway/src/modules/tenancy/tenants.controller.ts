import { Controller, Get, Post, UseGuards, Req, Res, Inject } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import Ajv from "ajv/dist/2020";
import { Guard } from "../../common/auth";
import { keyOf } from "../../common/idempotency/store";
import { Problem, validation, invalidField } from "../../common/errors/problem";
import { limits } from "../../config/config";
import { Tenants } from "./tenants.service";
import { type Create, createSchema } from "./schema";
const valid = new Ajv({ allErrors: true }).compile<Create>(createSchema);
function query(req: FastifyRequest, list = false) {
  const q = req.query as Record<string, unknown>;
  if (Object.keys(q).some((k) => !list || !["cursor", "limit"].includes(k)))
    throw new Problem("request.malformed");
  return q;
}
@Controller(["api/v1/tenants", "v1/tenants"])
@UseGuards(Guard)
export class TenantsController {
  constructor(@Inject(Tenants) private service: Tenants) {}
  @Post()
  async create(@Req() req: FastifyRequest, @Res({ passthrough: true }) res: FastifyReply) {
    query(req);
    if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json")
      throw new Problem("request.unsupported_media_type");
    // The DTO is flat. Bound work and response amplification before collecting Ajv errors.
    if (req.body && typeof req.body === "object" && Object.keys(req.body).length > 32)
      throw invalidField("");
    if (!valid(req.body)) throw validation(valid.errors ?? []);
    const result = await this.service.create(
      req.principal,
      req.correlation,
      keyOf(req.headers["idempotency-key"]),
      req.body,
    );
    res.header("Location", "/api/v1/tenants/" + result.body.id);
    if (result.replayed) res.header("Idempotent-Replayed", "true");
    return result.body;
  }
  @Get(":tenant_id")
  get(@Req() req: FastifyRequest<{ Params: { tenant_id: string } }>) {
    query(req);
    return this.service.get(req.principal, req.params.tenant_id);
  }
  @Get()
  list(@Req() req: FastifyRequest) {
    const { limit = String(limits.page), cursor } = query(req, true);
    if (
      typeof limit !== "string" ||
      !/^\d{1,3}$/.test(limit) ||
      Number(limit) < 1 ||
      Number(limit) > limits.maxPage
    )
      throw invalidField("/limit");
    if (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 512))
      throw invalidField("/cursor");
    return this.service.list(req.principal, Number(limit), cursor);
  }
}

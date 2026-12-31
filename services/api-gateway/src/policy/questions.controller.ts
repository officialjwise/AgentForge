import { Controller, Inject } from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import { Input, Op, type Call } from "../api/http";
import { invalidField } from "../common/errors/problem";
import { ending, look, question } from "./operations";
import { ordered, textOf } from "./question";
import { Questions } from "./questions.service";
import { Waiting } from "./waiting.service";
function textIn({ rawBody }: FastifyRequest) {
  if (!rawBody) throw invalidField("");
  return textOf(rawBody);
}
@Controller()
export class QuestionsController {
  constructor(
    @Inject(Questions) private readonly questions: Questions,
    @Inject(Waiting) private readonly waiting: Waiting,
  ) {}
  @Op(question) async ask(@Input() { principal, request, ctx }: Call<typeof question>) {
    return { ...(await this.questions.answer(principal.id, textIn(request), request.body, ctx)) };
  }
  @Op(look) async look(@Input() { principal, request }: Call<typeof look>) {
    return ordered(await this.waiting.look(principal.id, textIn(request), request.body));
  }
  @Op(ending) async over(@Input() { principal, request, ctx }: Call<typeof ending>) {
    return ordered(await this.waiting.over(principal.id, textIn(request), request.body, ctx));
  }
}

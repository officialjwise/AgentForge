import { Controller, Inject } from "@nestjs/common";
import { Input, Op, type Call } from "../api/http";
import { invalidField } from "../common/errors/problem";
import { question } from "./operations";
import { Questions } from "./questions.service";
@Controller()
export class QuestionsController {
  constructor(@Inject(Questions) private readonly questions: Questions) {}
  @Op(question) async ask(@Input() { principal, request, ctx }: Call<typeof question>) {
    const { rawBody, body } = request;
    if (!rawBody) throw invalidField("");
    return { ...(await this.questions.answer(principal.id, rawBody.toString("utf8"), body, ctx)) };
  }
}

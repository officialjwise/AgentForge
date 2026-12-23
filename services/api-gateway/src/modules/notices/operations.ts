import type { Operation } from "../../api/operation";
import { flag, id, list, named, note, nullable, oneOf, record, text, time } from "../../api/schema";
export const listNotices = {
  id: "listNotices",
  method: "GET",
  path: "/api/v1/notices",
  tag: "Notices",
  summary: "What the platform has to say at this moment",
  description:
    "While changes_paused is true, every change is refused as service.unavailable with reason maintenance, and reading goes on. Signing in and out, ending sessions and ending support access always work.",
  access: "user",
  status: 200,
  response: named(
    "Notices",
    record({
      changes_paused: flag,
      // The newest first.
      notices: list(
        named(
          "Notice",
          record({
            id: id("ntc"),
            kind: oneOf("announcement", "maintenance", "incident"),
            title: text(120),
            message: note(1000),
            starts_at: time,
            ends_at: nullable(time),
          }),
        ),
        20,
      ),
    }),
  ),
} as const satisfies Operation;
export const noticeOperations = [listNotices] as const;

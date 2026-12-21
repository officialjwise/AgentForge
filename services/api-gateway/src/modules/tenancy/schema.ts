import { limits } from "../../config/config";
import { suffix } from "../../common/ids";
export const idSchema = { type: "string", pattern: "^tnt_" + suffix + "$", maxLength: 30 };
export const createSchema = {
  type: "object",
  additionalProperties: false,
  required: ["slug", "display_name"],
  properties: {
    slug: { type: "string", pattern: "^[a-z0-9][a-z0-9-]+$", minLength: 2, maxLength: limits.slug },
    display_name: {
      type: "string",
      pattern: "^(?!.*[\\u0000-\\u001f])\\S.*$",
      minLength: 1,
      maxLength: limits.name,
    },
  },
};
export const tenantSchema = {
  type: "object",
  required: ["id", "slug", "display_name", "status", "created_at"],
  properties: {
    ...createSchema.properties,
    id: idSchema,
    status: { type: "string", enum: ["active", "suspended", "pending_deletion"] },
    created_at: { type: "string", format: "date-time" },
  },
};
export const pageSchema = {
  type: "object",
  properties: {
    data: { type: "array", items: tenantSchema, maxItems: limits.maxPage },
    page: {
      type: "object",
      properties: { next_cursor: { type: ["string", "null"] }, has_more: { type: "boolean" } },
      required: ["next_cursor", "has_more"],
    },
  },
  required: ["data", "page"],
};

export type Create = { slug: string; display_name: string };

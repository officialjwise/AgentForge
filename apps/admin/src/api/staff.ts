import type { Administration } from "@agentforge/sdk-administration";
import { adminClient, send, type AdminClient, type Result } from "./client";

type Schemas = Administration.components["schemas"];
export type StaffMember = Schemas["StaffMember"];
export type StaffMemberPage = Schemas["StaffMemberPage"];
export type StaffMemberDetail = Schemas["StaffMemberDetail"];
export type StaffStatus = StaffMember["status"];

/** An ID as the contract writes it. Anything else in an address names no request. */
export const STAFF_ID = /^stf_[0-7][0-9a-hjkmnp-tv-z]{25}$/;

/** The longest search that the API takes. */
export const SEARCH_MAX = 100;

export function listStaff(
  { status, q }: { status?: StaffStatus; q?: string },
  cursor?: string,
  client: AdminClient = adminClient(),
): Promise<Result<StaffMemberPage>> {
  return send(() =>
    client.GET("/admin/v1/staff", {
      params: {
        query: {
          limit: 25,
          ...(status ? { status } : {}),
          ...(q ? { q } : {}),
          ...(cursor ? { cursor } : {}),
        },
      },
    }),
  );
}

export function getStaffMember(
  id: string,
  client: AdminClient = adminClient(),
): Promise<Result<StaffMemberDetail>> {
  return send(() =>
    client.GET("/admin/v1/staff/{staff_id}", { params: { path: { staff_id: id } } }),
  );
}

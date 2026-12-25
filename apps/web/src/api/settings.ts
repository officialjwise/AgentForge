import type { components } from "@agentforge/sdk-typescript";
import { call, type ApiClient, type ApiResult } from "./client";

/**
 * An organization's settings (`GET /orgs/{org_id}/settings`, `PUT …/settings/{key}`). The server's
 * items are the source: their keys, types, limits, defaults, who may change them and their
 * revisions. The app adds only words for the keys it knows (src/lib/live-settings.ts); a key it
 * doesn't know is still shown, with the server's description.
 */

export type Setting = components["schemas"]["Setting"];
export type SettingGroup = Setting["group"];
/** A value as a setting holds it; null in a change goes back to the platform's value. */
export type SettingValue = Setting["value"];

/** Every setting of the organization. The API sends all of them on one page. */
export function listSettings(client: ApiClient, orgId: string): Promise<ApiResult<Setting[]>> {
  return call(client, async () => {
    const { data, error, response } = await client.GET("/api/v1/orgs/{org_id}/settings", {
      params: { path: { org_id: orgId } },
    });
    return { data: data?.data, error, response };
  });
}

/**
 * Changes one setting against the revision it was read at (`If-Match`); a newer revision answers 412.
 * `null` goes back to the platform's value. A value looser than the platform allows answers 403
 * `policy.denied` with `exceeds_restriction`; the security group asks for a recent second factor
 * (401 `auth.step_up_required`).
 */
export function changeSetting(
  client: ApiClient,
  orgId: string,
  setting: Pick<Setting, "key" | "revision">,
  value: SettingValue | null,
): Promise<ApiResult<Setting>> {
  return call(client, () =>
    client.PUT("/api/v1/orgs/{org_id}/settings/{setting_key}", {
      params: {
        path: { org_id: orgId, setting_key: setting.key },
        header: { "If-Match": `"${setting.revision}"` },
      },
      body: { value },
    }),
  );
}

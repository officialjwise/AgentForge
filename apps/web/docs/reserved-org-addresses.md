# DC-WEB-007: organization addresses the web app reserves

**Status:** open. The register row is added separately. The fix belongs to the control-plane API.

## The gap

An organization's address (its slug) is also the first segment of its pages in Forge Web: `/{org}`. Three first segments belong to the app itself:

| Address | What the app serves there |
|---|---|
| `api` | the same-origin proxy to the control-plane API (`/api/...`) |
| `auth` | the sign-in, sign-up, session and organization-choice pages (`/auth/...`) |
| `account` | kept for the person's own pages, which the preview already has under `/account/...` |

The web app refuses these three when an organization is created here (`RESERVED_ORG_SLUGS` in `src/lib/org-address.ts`, with a unit test). The API does not refuse them, so an organization can get one of them through another client, for example a direct API call. Its pages can't be reached in Forge Web: `/api` goes to the API, `/auth` to the auth pages, and `/account` will go to the person's own pages.

## What closes it

- The API refuses the three addresses when an organization is created (`CreateOrganization`) and when its address is changed (`UpdateOrganization` accepts `slug`). A refusal the web app can show at the address field (`resource.conflict` with a stated reason, or a field error) is enough. Until then the web app keeps its own refusal.
- Once the API refuses them, the web app maps the API's reason and keeps its local check only as a hint that saves a round trip.
- Organizations that already have one of the three addresses, if any exist, need a decision on how they get a new one. That decision is not made here.

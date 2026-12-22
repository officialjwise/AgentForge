/**
 * The isolated fixture preview runtime: the only module screens import for data. In the integrated
 * build next.config.ts aliases this specifier to ./disabled.ts, so none of the synthetic dataset,
 * the persona selector or the simulated decisions reach that bundle.
 */
export const PREVIEW_ENABLED = true as boolean;

export * as actions from "./store";
export {
  actorOf,
  usePreviewState,
  PREVIEW_STORAGE_KEY,
  type Outcome,
  type PreviewState,
} from "./store";
export {
  actionQueue,
  auditScope,
  notifications,
  search,
  searchIndex,
  type QueueItem,
  type SearchHit,
} from "./selectors";
export { FIXTURE_SNAPSHOT, PERSONAS, TEST_CURRENCY } from "./fixtures";
export { PREVIEW_COPY, PreviewToolsButton, ServiceNotice, SourceChip } from "./ui";
export {
  ALLOCATION_SERIES,
  INCIDENT_TREND,
  MODEL_USAGE,
  PERIODS,
  SECURITY_TREND,
  SUBSCRIPTIONS,
  INVOICES,
  TICKET_TREND,
  WORKERS,
} from "./fixtures-ops";

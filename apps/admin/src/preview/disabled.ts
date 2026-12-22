import type * as Real from "./runtime";

/**
 * TEMPORARY INTEGRATION BOUNDARY, replaced in 3E-4 by the administration API client
 * (docs/3e-4-integration-inventory.md).
 *
 * Stand-in for ./runtime in the integrated build (next.config.ts). It carries no fixture, persona or
 * simulated decision. Every export matches the real module's type, so the integrated build compiles,
 * but nothing here returns data: the console layout renders the "staff sign-in not available" state
 * before any screen runs. The real data path arrives with 3C and 3E-4.
 */
function unavailable(): never {
  throw new Error("The fixture preview is not part of the integrated build.");
}

export const PREVIEW_ENABLED: typeof Real.PREVIEW_ENABLED = false;
export const PREVIEW_STORAGE_KEY: typeof Real.PREVIEW_STORAGE_KEY = "af-admin-preview";
export const actions = new Proxy({}, { get: () => unavailable }) as typeof Real.actions;
export const actorOf: typeof Real.actorOf = unavailable;
export const usePreviewState: typeof Real.usePreviewState = () => null;
export const actionQueue: typeof Real.actionQueue = () => [];
export const auditScope: typeof Real.auditScope = () => "own";
export const notifications: typeof Real.notifications = () => [];
export const search: typeof Real.search = () => [];
export const searchIndex: typeof Real.searchIndex = () => [];
export const FIXTURE_SNAPSHOT: typeof Real.FIXTURE_SNAPSHOT = "";
export const PERSONAS: typeof Real.PERSONAS = [];
export const TEST_CURRENCY: typeof Real.TEST_CURRENCY = "";
export const MODEL_USAGE: typeof Real.MODEL_USAGE = [];
export const ALLOCATION_SERIES: typeof Real.ALLOCATION_SERIES = [];
export const PERIODS: typeof Real.PERIODS = [];
export const SUBSCRIPTIONS: typeof Real.SUBSCRIPTIONS = [];
export const INVOICES: typeof Real.INVOICES = [];
export const WORKERS = [] as unknown as typeof Real.WORKERS;
export const INCIDENT_TREND: typeof Real.INCIDENT_TREND = [];
export const TICKET_TREND: typeof Real.TICKET_TREND = [];
export const SECURITY_TREND: typeof Real.SECURITY_TREND = [];
export const PREVIEW_COPY: typeof Real.PREVIEW_COPY = {
  band: "",
  walkthroughBand: "",
  server: "",
} as unknown as typeof Real.PREVIEW_COPY;
export const PreviewToolsButton = (() => null) as unknown as typeof Real.PreviewToolsButton;
export const SourceChip = (() => null) as unknown as typeof Real.SourceChip;
export const ServiceNotice = (() => null) as unknown as typeof Real.ServiceNotice;
export type { Outcome, PreviewState, QueueItem, SearchHit } from "./runtime";

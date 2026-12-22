/** Fixed reference instant of the synthetic world, so every render is deterministic. */
export const FIXTURE_NOW = "2026-12-21T10:00:00Z";
const base = Date.parse(FIXTURE_NOW);

/** An ISO time `minutes` before the reference instant. */
export function ago(minutes: number): string {
  return new Date(base - minutes * 60_000).toISOString();
}
/** An ISO time `days` after the reference instant. */
export function inDays(days: number): string {
  return new Date(base + days * 86_400_000).toISOString();
}
export const H = 60;
export const D = 24 * 60;

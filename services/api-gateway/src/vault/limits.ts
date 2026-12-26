// In milliseconds, apart from the two numbers of places. The store's own limit is shorter than `call`, so
// that a slow read ends as a refusal that the store has recorded. None of them is raised to hide that
// something is slow.
export const evidenceLimits = {
  // How many calls run at the same time, and how many of them for one organization. Provisional: nobody
  // has measured yet how long the store takes.
  all: 4,
  each: 1,
  place: 1000,
  call: 8000,
  // How often the store is asked about itself, and when its last word is too old to rely on.
  look: 60_000,
  stale: 150_000,
  // After a refusal it is asked again at once, but not more often than this.
  again: 5000,
  // Two hours more than there are between two full verifications.
  verified: 26 * 3600_000,
};
export type Limits = typeof evidenceLimits;

// How long to wait before the next attempt: twice as long each time, up to a limit, and never the
// same for everybody who waits.
export function retrySeconds(attempt: number, cap: number) {
  return Math.min(2 ** attempt, cap) * (0.75 + Math.random() * 0.25);
}

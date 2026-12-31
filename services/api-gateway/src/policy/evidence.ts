// Whether the records of a step can be written as evidence. What puts much at stake happens only then
// (FR-POL-005). The owner has not decided yet what counts as written, so the answer is no. There is no setting
// for it: only a test puts something else here.
export interface Evidence {
  readonly writable: () => boolean | Promise<boolean>;
}
export const undecided: Evidence = { writable: () => false };

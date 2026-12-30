// What the engine can judge, as the contract has it.
import table from "@agentforge/contracts/policy/actions.v1.json" with { type: "json" };
import type { Action, ResourceType, Risk } from "@agentforge/contracts/policy/v1";
export interface About {
  readonly runtime: string | null;
  readonly resource: ResourceType | null;
  readonly risk: Risk | null;
  readonly person_only: boolean;
  readonly starts: boolean | null;
  readonly run: "always" | "for_permission" | "never" | "optional";
  readonly previous_attempt: boolean;
}
export const actions = table.actions as Readonly<Record<Action, About>>;
export const isAction = (name: string): name is Action => Object.hasOwn(actions, name);

/** Questions shared by the home and pricing pages. Answers must stay factually current. */
export interface FaqItem {
  q: string;
  a: string;
}

export const faq: FaqItem[] = [
  {
    q: "Can I use AgentForge today?",
    a: "Not yet. This website is the first delivered piece, and it runs as a private local preview. The platform itself is being built in phases, starting with the engineering foundation and ForgeSensor, the runtime evidence collector. Every capability on this site is labeled with its real status.",
  },
  {
    q: "Is AgentForge a wrapper around another coding agent?",
    a: "No. The agent harness, policy engine, runtime and evidence pipeline are our own implementation. Models from Anthropic (primary) and Google (secondary) propose structured actions; a deterministic harness decides whether they run, runs them in the selected workspace and records what actually happened.",
  },
  {
    q: "What does forensic readiness mean here?",
    a: "The platform is designed so a human task, a model call, a tool action, a commit, a build artifact, a deployment and a runtime event can be linked with independently collected evidence. Each link is marked observed, corroborated, inferred or unknown, and gaps are reported. It does not promise legal admissibility or perfect attribution.",
  },
  {
    q: "Will my source code be sent to a model provider?",
    a: "Only the context a run needs, from repositories you authorize, with secret and ignore exclusions applied. Sending data to a different provider through a fallback must be visible and approved by policy. Organizations will be able to restrict providers and regions.",
  },
  {
    q: "Which platforms will be supported?",
    a: "The plan covers macOS (Apple silicon first), Windows and Linux for the IDE and CLI, and AWS as the first managed cloud. Nothing is downloadable yet. Each platform is listed as available only after a signed build passes install and update tests on it.",
  },
  {
    q: "How much will it cost?",
    a: "Pricing has not been set. Free, Pro, Teams and Enterprise tiers are working hypotheses. Prices, quotas, trials and the payment provider need owner approval before they are published.",
  },
];

# AgentForge product film V2: script and storyboard

Runtime 4:31.4 (8,142 frames at 30 fps). The composition is laid out at 1920 × 1080 and rendered
at scale 2, so the master is a native 3840 × 2160 render of vector interface elements, not an
upscale. Timings come from the measured narration audio (`narration/timeline.json`).

V1 (2:20, thirteen scenes) is superseded. V2 keeps its strongest parts (the brand system, the
Forge IDE build sequence, the design studio views, the evidence chain and the honesty labels) and
rebuilds the rest around one continuous story.

## The story in one paragraph

Acme's team wants an inventory system, "Stockroom". They plan it together in a shared workspace,
approve a design, and agents build it under their review. Release 1.4.0 goes out through a governed
pipeline. After the rollout, ForgeSensor observes a connection attempt nobody expected, ForgeShield
raises a finding, and an investigator reconstructs what happened from preserved evidence, with the
observed facts kept apart from the inferences. People approve every consequential step.

All of it is synthetic and shared with the website through
`apps/website/src/content/story.ts`.

## Honesty rules applied to every frame

- The platform is in development. From the lifecycle scene to the end of governance the top-right
  corner reads **Platform in development · Concept preview**. The opening and the closing carry
  the same statement in their own text.
- Every product window is a concept preview. Telemetry, evidence, findings and people carry a
  dashed *Synthetic* tag where they first appear.
- People are original illustrations: out-of-focus silhouettes in the foreground and names, roles,
  cursors, comments and approvals inside the interface. No photograph or footage of a real
  person is used, and nobody shown is a customer.
- The narration says what AgentForge *is being built* or *is designed* to do. It names no
  customer, benchmark, certification, date or price, and no technology AgentForge is built with.
- The investigation shows what was observed, what is corroborated, what is inferred and what is
  unknown. The assistant suggests; the investigator decides. Nothing claims guilt, attribution or
  certainty.
- The closing call to action offers no sign-up: early access is not open.

## Visual language

- **Depth.** Every scene is a CSS 3D stage (`components/Stage.tsx`): interface planes at real
  depths, a camera that dollies, trucks and orbits, depth of field, floor reflections, dust and
  bokeh. Motion never stops inside a scene.
- **Devices and rooms.** Laptop, monitor and phone mockups (`components/Devices.tsx`) on a dark
  desk, with screen spill and glass sheen.
- **People.** Foreground silhouettes (`components/People.tsx`) and in-product presence: avatars,
  named cursors, comments, approvals.
- **Light.** Violet key light; cyan for runtime observation; amber for evidence; red only for
  the incident. Anamorphic flares on impacts, light sweeps on reveals.
- **Type.** Inter for headlines with masked word reveals; JetBrains Mono for labels.
- **Transitions.** Camera moves, pushes through screens and light wipes join the scenes. Plain
  dissolves are the exception.

## Scenes

Times are scene starts. "Sound" lists the effects cued to picture (`audio/sfx.json`).

### 1. Open: why it matters · 0:00.0–0:19.9

**Narration.** Every organization runs on software. But building it is only part of the
challenge. Teams have to plan together, deliver on time, and ship securely. They need to
understand what is really happening inside their systems. And when something goes wrong, they
need evidence they can trust.

**Picture.** One unbroken camera move forward through a dark space, past five vignettes.
1. *Runs on software*: a horizon of softly lit service tiles, pulses travelling between them.
2. *Only part of the challenge*: the camera passes an editor full of code; behind it more work
   appears: a board, a pipeline, alerts.
3. *Plan, deliver, ship*: two team silhouettes at separate desks; a timeline where a milestone
   slips ("9 days late"), a pipeline whose deployment fails, tools with broken links.
4. *What is really happening*: a running service, its processes and connections; one connection
   pulses red: "Unexpected activity".
5. *Evidence they can trust*: an investigator's silhouette in front of scattered log fragments
   with gaps and mismatched times. Three questions surface: What happened? When? Who approved it?
The fragments collapse into a single point of light.

**Sound.** Low room tone; soft pulses; a failed-deploy thud; an alert tone; glitch ticks on the
fragments; a rising swell into the title.

### 2. Title · 0:19.9–0:28.9

**Narration.** This is AgentForge. One intelligent engineering platform, developed by J-Wise Tech
Solutions.

**Picture.** The point of light opens into the AgentForge mark with a flare; the wordmark
resolves under a light sweep. Line: *One intelligent engineering platform*. Then *Developed by
J-Wise Tech Solutions*, and small: *Product film · Concept previews · Platform in development*.

**Sound.** Impact on the mark; shimmer on the wordmark.

### 3. Lifecycle · 0:28.9–0:45.3

**Narration.** It is being built to connect the whole journey, from the first idea to production
and beyond. Planning, design, code, testing, security, deployment, monitoring and investigation.
One ecosystem, where people and AI agents work side by side.

**Picture.** The camera pulls back from the mark to a rail of twelve connected stages in depth:
Idea, Requirements, Planning, Architecture, Design, Implementation, Testing, Security review,
Approval, Deployment, Monitoring, Investigation. A pulse of light runs the rail and each stage
lights as it is named. People (avatars) and agents (cores) take their places along it, paired.

**Sound.** A tick per stage; a soft whoosh for the camera.

### 4. Plan and collaborate · 0:45.3–1:06.2

**Narration.** It starts in a shared workspace. Describe an idea, and AgentForge helps your team
turn it into requirements, milestones and tasks, with owners, dependencies and blockers in plain
view. Managers assign the work, and agents take on what they are given. As code, tests and
approvals land, the plan keeps itself up to date.

**Picture.** The Stockroom workspace on a wide display, an engineering manager's silhouette in
the foreground. The idea is typed; requirements, five milestones and task cards fly into a
board, each with an owner (person or agent), dependency lines and one amber *Blocked* card.
Kofi's cursor assigns the migration to the DevOps agent; the Engineer agent takes a task. A pull
request and a test result attach to it, the card moves to *In review*, the milestone ring and
the timeline advance, the activity feed ticks, and an AI-written summary appears, labelled as
such.

**Sound.** Typing; card ticks; a soft chime when the milestone advances.

### 5. Design before code · 1:06.2–1:16.2

**Narration.** Design comes before code. Architects and designers review the architecture, the
wireframes and the interface, and nothing is built until it is approved.

**Picture.** Three artifact windows at different depths (architecture, wireframes, interface),
the website's design-studio views. Lena's and Ama's cursors comment and approve; approval stamps
land; a lock opens: *Ready to build*.

**Sound.** Two approval stamps; a lock click.

### 6. Build and verify · 1:16.2–1:47.6

**Narration.** Then the agents get to work. ForgeCore plans each task, and ForgeHarness carries
it out, one authorized step at a time. ForgeRuntime gives every task an isolated workspace, where
ForgeTerminal runs real commands. ForgeIndex finds the right code, and ForgeMemory keeps the
context. ForgeTest runs the real tests. ForgeBrowser checks the running app. And ForgeArtifacts
keeps every result. A reviewer agent checks the change, and an engineer makes the final call.

**Picture.** The camera pushes into Forge IDE on a monitor. Each module is shown doing its job,
with a callout as it is named: the plan (ForgeCore), the step loop of request, policy check, run
and result (ForgeHarness), the workspace boundary (ForgeRuntime), the terminal (ForgeTerminal),
a code search with references (ForgeIndex), a saved checkpoint (ForgeMemory), a failing test
fixed and run again (ForgeTest), the running app checked in a browser (ForgeBrowser) and the
stored results (ForgeArtifacts). The reviewer agent reports; an engineer's silhouette leans in
and Marco approves the pull request.

**Sound.** Typing; a failed-test tick and a pass chime; a camera shutter for the browser check;
an approval click.

### 7. Surfaces and identity · 1:47.6–2:02.0

**Narration.** Work where you already work: in Forge IDE, the Forge Extension, the Forge CLI, or
Forge Web. ForgeIdentity gives every person and every agent one identity, with only the access
their role allows.

**Picture.** A slow orbit around four devices on a desk: Forge IDE on a laptop, the Forge
Extension in an editor panel, the Forge CLI in a terminal, Forge Web on a display and a phone.
One identity thread links people and agents to every surface; role chips show what each may do.

**Sound.** A whoosh for the orbit; soft ticks as the surfaces link.

### 8. ForgeMCP · 2:02.0–2:24.5

**Narration.** Agents are only as useful as the work they can actually do. ForgeMCP connects them
to the tools your teams rely on: repositories, files, databases, build systems, browsers, cloud
infrastructure and more. Every request is checked against scoped permissions. Sensitive actions
wait for a person, and every tool call leaves a record.

**Picture.** An agent core on the left, the ForgeMCP gateway in the centre, eleven tool families
arranged in depth on the right; each lights as it is named. A request travels to the gateway;
four checks pass (identity, scope, arguments, policy); the policy asks for a person; Marco
approves; the call runs against Git and GitHub; the result returns to the agent; a record drops
into the audit trail. A second request, to deploy to production, is refused.

**Sound.** Data blips along the beams; four check ticks; an approval click; a soft refusal tone.

### 9. ForgeDeploy · 2:24.5–2:45.2

**Narration.** When a change is approved, ForgeDeploy takes it to production with the same care.
Reviewed, tested and scanned, it is built once, then verified and signed. It proves itself in
staging, and a named person approves the release. Then it rolls out gradually, while ForgeObserve
watches its health, with a rollback ready if it is needed.

**Picture.** The camera trucks along a pipeline in depth: review, tests, security scan
(ForgeShield), build, a signed artifact. The artifact travels to the staging environment, an
island of instances; Kofi approves the release; production instances switch from 1.3.2 to 1.4.0
at 10, 50 and 100 percent; ForgeObserve's health panel stays green; a *Rollback to 1.3.2* handle
waits. Callouts name the modules involved.

**Sound.** Stage ticks; a seal on the signature; an approval click; a rising pad for the
rollout.

### 10. ForgeSensor · 2:45.2–2:59.9

**Narration.** Once software is running, ForgeSensor is designed to show what is actually
happening inside it. Processes, files, network connections and runtime events, observed at the
system level. And it is honest about what it cannot see.

**Picture.** The running service as a core in space, with orbiting processes, file activity,
network connections and an event stream flowing toward the viewer. One connection attempt, to an
address nobody expected, is blocked and turns red. A collection-status panel shows what is
covered and a marked gap: *Not observed: 14 seconds*.

**Sound.** A data-stream texture; an alert on the blocked connection.

### 11. ForgeShield · 2:59.9–3:13.6

**Narration.** ForgeShield watches for risk across the whole lifecycle: vulnerable dependencies,
exposed secrets, unusual behavior at runtime. When something looks wrong, it raises a finding for
the security team.

**Picture.** Checks sweep the lifecycle rail: dependencies, secrets, runtime behaviour. The
blocked connection becomes FINDING-0042; a security analyst's silhouette reviews it; Priya opens
a case and requests a rollback, which waits for approval.

**Sound.** A scan sweep; a finding tone.

### 12. ForgeForensics: the investigation · 3:13.6–3:57.0

**Narration.** And when an incident demands answers, ForgeForensics is designed to be ready,
because the evidence is preserved from the start. An investigator opens a case, and the timeline
comes together: what happened, when, and which people, processes and agents were involved. Every
record is sealed, verified, and tracked through a chain of custody. A forensic assistant helps
organize the evidence and suggests the next question, always separating what was observed from
what is inferred, and what is still unknown. The investigator stays in charge of the findings,
and the report is ready for independent review. For incident response, audits and AI governance,
that means answers backed by evidence.

**Picture.**
1. Records from five sources (agent runtime, Git provider, build system, ForgeDeploy,
   ForgeSensor) seal into a chain.
2. An investigator's silhouette opens CASE-0207. A timeline in depth assembles from the dependency
   change to the blocked connection, with lanes per source and the process tree beside it.
3. A verification sweep seals each record: hash verified, signature valid. The chain-of-custody
   ledger fills: acquired, sealed, verified, accessed.
4. The relationship graph: solid links are observed, double links corroborated, a dashed link
   inferred, a dotted span unknown. The forensic assistant summarises and offers three questions.
5. Sam adds a note and marks the inferred link "pending comparison"; the report assembles with
   its counts: *Ready for independent review*.
6. The value, in words around the report: incident response, audit readiness, AI governance,
   supply-chain investigations, evidence preservation.

**Sound.** Seals; a verification sweep; soft ticks on the graph; a page turn for the report.

### 13. Governance · 3:57.0–4:07.0

**Narration.** Through it all, people stay in control. Policy decides what agents may do. Roles
define who can approve. And every decision is on the record.

**Picture.** Requests pass a policy gate: allowed, needs approval, refused. A roles panel shows
who may approve what. One approval, bound to an exact change, is signed by a person; the decision
joins the audit trail.

**Sound.** Gate ticks; an approval stamp.

### 14. Closing · 4:07.0–4:31.4

**Narration.** From the first idea to the final deployment. From everyday engineering to the
moments that demand answers. AgentForge. One intelligent platform for building, securing,
operating and understanding software. Developed by J-Wise Tech Solutions. In development now.

**Picture.** The whole ecosystem gathers in one orbit: people, agents, the workspace, the IDE,
the pipeline, the sensor, the case. It resolves into the mark and wordmark. *Build intelligently.
Deliver securely. Investigate confidently.* Then *Developed by J-Wise Tech Solutions*, the *In
development now* pill, the site's two honest links, and the footnote: concept previews and
illustrative data throughout.

**Sound.** A riser into the final impact; a wide resolved chord; a long tail to silence.

## Sound

- **Voice.** Synthetic (Kokoro `af_heart`), slower in the opening and closing, with scripted
  pauses. Checked by speech recognition; not reviewed by a professional reader.
- **Score.** Original and procedural (`audio/score.py`): tense and sparse for the opening, an
  impact on the title, forward motion through planning and building, cooler and investigative
  for sensor, shield and forensics, a suspension that resolves under governance, and a wide final
  chord.
- **Effects.** Original and procedural (`audio/sfx.py`), cued to picture from `audio/sfx.json`.
- **Mix.** Speech-forward, about −16 LUFS integrated, true peak under −1.5 dBTP.

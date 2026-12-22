# ADR-0039: Voice interaction in the customer workspace

| Field | Value |
|---|---|
| Status | Proposed (written by the Phase 3D session; acceptance is the owner's). **The number is provisional**: 0024 to 0029 and 0036 are taken, 0031 to 0038 may be reserved or in use on other branches. The coordinator assigns the final number before merge |
| Date | 2026-12-21 |
| Deciders | Daniel Amoako Kodua (product owner, J-Wise Tech Solutions); proposed by the Phase 3D session (`feat/3d-customer-web`) |
| Finalize in | Before any server-side speech, a model call from voice, or audio storage. At the latest, Phase 6 (model gateway) and Phase 11A (Forge Web) |
| Related | [ADR-0030](ADR-0030-customer-web-workspace-foundation.md) (workspace foundation, Proposed); [workspace preview](../../apps/web/docs/workspace-preview.md), section Voice; root `CLAUDE.md` section 5 (model gateway) and section 8 (privacy and enterprise policy) |

## Context

Daniel asked for two voice features in the customer workspace, modelled on what he uses elsewhere:

- **Dictation:** a microphone in the task composer that turns speech into editable text before
  anything is sent.
- **Talk to AgentForge:** a spoken conversation with the agent.

He set conditions. Review the architecture first. Use no paid service and no external dependency
that needs credentials without his approval. Record a proposed decision before any provider or
infrastructure choice. Show every state: recording, listening, processing, speaking, muted,
permission denied and error.

Voice is architecturally significant for three reasons. Audio is personal data, and speech about
code can contain secrets. The browser's default speech recognition in Chromium sends audio to a
cloud service (Google), which would be an unapproved third-party transfer. And a conversational
agent would route through the model gateway, so it falls under the gateway's budget, provider-choice,
evidence and redaction rules.

## Decision (for the preview, now)

1. **On-device recognition only.** The preview uses the Web Speech API only when the browser can
   promise on-device processing. With the current API that means `SpeechRecognition.available({
   langs, processLocally: true })` and `recognition.processLocally = true`; with the older one,
   `availableOnDevice` and `mode = "ondevice-only"`. When neither exists, or the language is
   unavailable, the feature reports **not available in this browser**. There is never a fallback to
   cloud recognition.
2. **Language packs on request.** When the browser reports the pack as downloadable, the
   interface says so and fetches it only after an explicit click. The download comes from the
   browser vendor and carries no audio.
3. **No recording, no upload, no storage.** The microphone stream feeds a local `AnalyserNode` for
   the level meter and the browser's recogniser, and is released when dictation or the conversation
   ends. No audio and no transcript leaves the tab. The transcript exists only in the composer draft
   (per organization, in the tab) and in the open conversation.
4. **Spoken replies use local voices only.** `speechSynthesis` is used only with voices that report
   `localService`. Without one, the reply is shown as text.
5. **No model is called.** Talk to AgentForge replies with scripted, labelled samples
   ("AgentForge (sample)", "Sample replies"). "Use as task draft" hands what you said to the
   composer, and the normal task flow, with its plan approval, applies from there.
6. **The person starts it.** The microphone opens only from the Dictate button or the Talk dialog.
   It is never opened automatically, and closing or navigating releases it. Mute closes the
   microphone stream, not only recognition, and a start abandoned while it waits for a prompt or a
   download releases whatever it opens later.
7. **States are explicit.** Dictation: checking, unsupported, speech pack needed, downloading,
   asking for the microphone, listening (level and timer), finishing, microphone blocked, no
   microphone, error. Conversation: getting ready, speech pack needed, listening, thinking, speaking,
   muted, microphone blocked, not available, error.

Code: `apps/web/src/components/workspace/voice.ts` (the adapter) and `VoiceInput.tsx` (state and UI).
Tests: unit tests for availability, refusal without on-device support, result parsing, error
mapping and sample replies; unit tests of the dictation hook and the conversation session with fake
recognisers and microphones (cancellation races, mute, cleanup, no automatic start); browser tests
with stand-ins for recognition and the microphone.

## Options for production (open; owner decision required)

| Option | What it is | For | Against |
|---|---|---|---|
| A. On-device browser recognition (this preview) | Web Speech API, `processLocally` | No audio leaves the device, no cost, no credentials | Browser support is limited and uneven; accuracy and languages depend on the device; no server-side evidence or policy hook |
| B. Server speech-to-text through the model gateway | Audio streamed to a backend, then to an approved speech provider (for example the Google Gen AI SDK already in the stack, or another approved vendor) | Consistent accuracy, every browser, central policy, budget and audit | Audio becomes regulated personal data in transit; needs a provider decision, a data processing review, retention rules, budget, and redaction before transcripts reach logs or evidence |
| C. Self-hosted speech-to-text in the execution plane | An open model (licence review needed) on AgentForge infrastructure | No third-party audio transfer, works in any browser | Compute cost and capacity, ops burden, model licence review; not possible before Phase 4 and Phase 9 infrastructure |
| D. Conversational voice agent | B or C plus the model gateway plus text-to-speech, streamed in both directions (SSE or a justified WebSocket) | The full "talk to the agent" experience | Everything in B, plus streaming infrastructure, cost per minute, latency targets, barge-in, and a consented, redacted evidence record of what was said and done |

Recommended path, for the owner to confirm: keep A as the default. Add B behind an
organization policy setting (off by default, region-pinned, no audio retention, transcripts redacted
and treated like prompts) once the model gateway exists (Phase 6). Consider D only after B is
measured. C stays an evaluation item.

## Consequences

- No new dependency, credential, paid service or network destination. The preview stays inside
  the "no request beyond this origin" rule, and the browser tests check it.
- Voice is unavailable in browsers without on-device recognition. That is deliberate.
- If B or D is adopted: settings keys for enabling voice and choosing the provider (namespaced,
  organization policy, not a client switch); a consent notice; retention set to none for audio;
  redaction of transcripts; evidence records that hold the transcript hash and the policy decision,
  not the audio; budget and rate limits in the gateway; a threat model update (prompt injection by
  voice, an always-on microphone, impersonation).

## Owner decisions pending

1. Accept on-device recognition as the only voice path for now (this ADR's preview decision).
2. Whether server-side speech is wanted at all, and if so which provider. Daniel's approval is
   needed before any paid service or credentialed dependency.
3. Retention: proposed no audio retention and transcripts handled as prompts.
4. Whether Talk to AgentForge becomes a real conversational agent (option D), and when.
5. The final ADR number (coordinator).

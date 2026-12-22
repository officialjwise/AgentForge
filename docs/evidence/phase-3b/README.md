# Phase 3B evidence

What was checked for identity, organizations, authorization, cases, evidence access and email, with which result, and what was not checked. How to run the backend and its tests is in [Local development](../../setup/local-development.md).

## Not checked

| What | State | What is missing |
|---|---|---|
| Google sign-in with Google | NOT RUN | Credentials, see [Google sign-in](../../setup/oauth-google.md) |
| GitHub sign-in with GitHub | NOT RUN | Credentials, see [GitHub sign-in](../../setup/oauth-github.md) |
| Email to a real mailbox | NOT RUN | A mail provider and a staging server, see [Email](../../setup/email-configuration.md) |
| Reading evidence from the real vault | BLOCKED | Phase 2B is not merged. The gateway side is tested with a synthetic store |
| Timelines, verification reports, raw evidence and export bundles | BLOCKED | Phase 2C |

## Trying Google and GitHub for real

Fill in a row after each attempt. Enter no address, name or credential.

| Date | Provider | First sign-in | Sign-in again | Cancelled | Same address, second provider |
|---|---|---|---|---|---|
| | Google | | | | |
| | GitHub | | | | |

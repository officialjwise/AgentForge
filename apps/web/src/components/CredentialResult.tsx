"use client";

import { Alert } from "@agentforge/ui/react";

/**
 * State S8: what `createServiceIdentity` and `rotateServiceIdentity` answer (`IssuedServiceIdentity`).
 * - `credential: client_secret` with a secret: shown here once. apps/web never stores it.
 * - `credential: client_secret` with `client_secret: null`: a repeated request; the secret went to
 *   the first answer and can't be shown again. Rotate to get a new one.
 * - `credential: private_key`: the program signs with a key that never leaves it; there is never a
 *   secret to show.
 * A rotation also gives a new `client_id`, and the former credential stops working at once.
 */
export interface IssuedCredential {
  client_id: string;
  credential: "client_secret" | "private_key";
  client_secret: string | null;
  issuer: string;
}

export function CredentialResult({
  issued,
  rotated,
  name,
  note,
}: {
  issued: IssuedCredential;
  /** A line under the result, such as the preview's "sample value" notice. */
  note?: string;
  /** Whether this answers a rotation: the former credential stopped working. */
  rotated: boolean;
  name: string;
}) {
  const once = issued.credential === "client_secret" && issued.client_secret !== null;
  const alreadyShown = issued.credential === "client_secret" && issued.client_secret === null;
  return (
    <Alert
      tone={alreadyShown ? "warning" : "success"}
      title={
        alreadyShown
          ? "The secret was already shown"
          : rotated
            ? `${name}: new credential issued`
            : `${name} created`
      }
    >
      <dl className="credential-list">
        <div>
          <dt>{rotated ? "New client ID" : "Client ID"}</dt>
          <dd className="af-mono">{issued.client_id}</dd>
        </div>
        <div>
          <dt>Issuer</dt>
          <dd className="af-mono">{issued.issuer}</dd>
        </div>
        {once ? (
          <div>
            <dt>Client secret</dt>
            <dd className="af-mono credential-secret">{issued.client_secret}</dd>
          </div>
        ) : null}
      </dl>
      <p style={{ margin: "var(--af-space-2) 0 0" }}>
        {once
          ? "Copy the secret now. It is shown only this once and isn’t stored anywhere you can read it again."
          : alreadyShown
            ? "It went to the first answer to this request and can’t be shown again. If nobody kept it, rotate the credential to get a new one."
            : "This program signs its requests with its own private key, which never leaves it. There is no secret to show."}
        {rotated ? " The former credential and its tokens stopped working at once." : ""}
      </p>
      {note ? (
        <p className="text-xs muted" style={{ margin: "var(--af-space-1) 0 0" }}>
          {note}
        </p>
      ) : null}
    </Alert>
  );
}

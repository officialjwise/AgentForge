import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { CredentialResult, type IssuedCredential } from "@/components/CredentialResult";

function render(issued: IssuedCredential, rotated = false): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<CredentialResult issued={issued} rotated={rotated} name="CI reader" />));
  const text = host.textContent ?? "";
  act(() => root.unmount());
  return text;
}

const base = { client_id: "client-example", issuer: "https://identity.example.test" };

describe("the credential result (S8)", () => {
  it("shows a client secret once, with the client ID", () => {
    const text = render({ ...base, credential: "client_secret", client_secret: "sample-value" });
    expect(text).toContain("sample-value");
    expect(text).toContain("client-example");
    expect(text).toMatch(/shown only this once/);
  });

  it("says a repeated answer's secret was already shown, and shows none", () => {
    const text = render({ ...base, credential: "client_secret", client_secret: null });
    expect(text).toMatch(/already shown/);
    expect(text).not.toMatch(/Client secret/);
  });

  it("never shows a secret for an identity that signs with its own key", () => {
    const text = render({ ...base, credential: "private_key", client_secret: "ignored" });
    expect(text).not.toContain("ignored");
    expect(text).toMatch(/no secret to show/);
  });

  it("says that a rotation gave a new client ID and stopped the former credential", () => {
    const text = render(
      { ...base, credential: "client_secret", client_secret: "sample-value" },
      true,
    );
    expect(text).toMatch(/New client ID/);
    expect(text).toMatch(/former credential and its tokens stopped working/);
  });
});

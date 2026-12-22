import { act, Suspense } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import {
  PreviewProvider,
  PreviewStore,
  SAMPLE_STORAGE_KEY,
  usePreviewState,
} from "@/preview/store";

/** Prints which dataset the component sees, the way the organization list does. */
function Probe() {
  const { sample } = usePreviewState();
  return <p data-testid="probe">{sample ? "sample" : "new account"}</p>;
}

function App() {
  return (
    <PreviewProvider>
      <Suspense>
        <Probe />
      </Suspense>
    </PreviewProvider>
  );
}

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("hydration with a stored sample-data choice", () => {
  it("keeps the store's starting state as the server snapshot", () => {
    const store = new PreviewStore();
    store.setSampleData(true, false);
    expect(store.get().sample).toBe(true);
    expect(store.getServerSnapshot().sample).toBe(false);
  });

  // Regression: /auth/select-organization and /auth/invitation hydrate inside a Suspense boundary;
  // the stored "sample on" choice must not make that first render differ from the server HTML.
  it("hydrates a Suspense boundary without a mismatch, then shows the stored choice", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<App />);
    document.body.appendChild(container);
    expect(container.textContent).toBe("new account");

    localStorage.setItem(SAMPLE_STORAGE_KEY, "on");
    const errors: unknown[] = [];
    await act(async () => {
      hydrateRoot(container, <App />, { onRecoverableError: (e) => errors.push(e) });
    });
    expect(errors).toEqual([]);
    expect(container.textContent).toBe("sample");
  });
});

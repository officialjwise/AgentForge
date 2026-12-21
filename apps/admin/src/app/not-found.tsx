import Link from "next/link";

export default function NotFound() {
  return (
    <main
      id="main"
      style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "2rem 1rem" }}
    >
      <div className="walk-card">
        <p
          className="subtle"
          style={{
            fontSize: "var(--af-text-xs)",
            textTransform: "uppercase",
            letterSpacing: "var(--af-tracking-caps)",
          }}
        >
          Staff console
        </p>
        <h1 className="page-title" style={{ marginTop: "0.5rem" }}>
          Page not found
        </h1>
        <p className="muted" style={{ marginTop: "0.5rem" }}>
          There is no console page at this address.
        </p>
        <p style={{ marginTop: "1rem" }}>
          <Link href="/">Go to the overview</Link>
        </p>
      </div>
    </main>
  );
}

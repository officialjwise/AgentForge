import { FileClock, Fingerprint, KeyRound, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Mark } from "../shell/Logo";

const POINTS = [
  {
    icon: ShieldCheck,
    text: "A separate staff identity realm, token audience and session cookie. Customer accounts never work here.",
  },
  {
    icon: Fingerprint,
    text: "A second factor at every sign-in, and a fresh one before every change. Passkeys are supported.",
  },
  {
    icon: KeyRound,
    text: "No standing access to tenant content, evidence or secrets, for any role.",
  },
  {
    icon: FileClock,
    text: "Every decision, allowed or denied, is appended to a hash-chained audit trail.",
  },
];

/**
 * The staff authentication layout: product statement on the left, the task on the right. Below
 * 960 px the statement is dropped and the task fills the screen. `band` is the environment notice.
 */
export function AuthSplit({ children, band }: { children: ReactNode; band: ReactNode }) {
  return (
    <>
      <div className="env-band" role="note">
        {band}
      </div>
      <div className="auth-split">
        <aside className="auth-aside" aria-label="About the staff console">
          <div className="auth-brand">
            <Mark size={26} />
            <span>
              <span className="auth-brand-name">AgentForge</span>
              <span className="auth-brand-sub">Staff console</span>
            </span>
          </div>
          <div className="auth-claim">
            <h2>Platform administration, governed by default.</h2>
            <p>
              Approvals, configuration, operations and audit for AgentForge staff, under the
              platform permission matrix.
            </p>
          </div>
          <ul className="auth-points">
            {POINTS.map(({ icon: Icon, text }) => (
              <li key={text}>
                <Icon size={18} aria-hidden="true" />
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </aside>
        <main id="main" className="auth-main">
          <div className="auth-brand auth-brand-compact">
            <Mark size={22} />
            <span>
              <span className="auth-brand-name">AgentForge</span>
              <span className="auth-brand-sub">Staff console</span>
            </span>
          </div>
          {children}
        </main>
      </div>
    </>
  );
}

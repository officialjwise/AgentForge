import { ShieldOff } from "lucide-react";
import { Alert } from "@agentforge/ui/react";
import { AuthSplit } from "./AuthSplit";

/**
 * What every route renders in an integrated build: no fixture data, no persona, no preview tools.
 * Staff sign-in needs the administration API and the staff realm (3C), which do not exist yet.
 */
export function IntegratedUnavailable() {
  return (
    <AuthSplit
      band={
        <>
          <strong>Staff environment</strong>
          <span className="env-sep" aria-hidden="true" /> Integrated build · no operator port is
          merged
        </>
      }
    >
      <div className="auth-card">
        <div className="auth-heading">
          <span className="auth-icon" data-tone="warning">
            <ShieldOff size={20} aria-hidden="true" />
          </span>
          <h1 className="auth-title">Staff sign-in is not available yet</h1>
          <p className="auth-lede">
            This is the integrated build of the Platform Administration Console. It has no fixture
            data and no preview persona. Sign-in, sessions and every panel need the administration
            API and the staff identity realm, which do not exist yet.
          </p>
        </div>
        <Alert tone="info" title="Nothing here signs you in">
          No credential is collected and no request leaves this origin. Customer accounts never work
          here: the console accepts only staff-realm sessions.
        </Alert>
        <p className="auth-foot">
          <span>Integrated build</span>
          <span>Phase 3C and 3E-4 pending</span>
        </p>
      </div>
    </AuthSplit>
  );
}

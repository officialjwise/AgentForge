-- A result that is known only after the worker had lost the process (ADR-0054). New columns only.
ALTER TABLE runtime.run_attempts
 -- When the broker lost the attempt for the last time. A result counts only if the worker came back in time.
 ADD lost_at timestamptz,
 ADD recovered boolean NOT NULL DEFAULT false,
 ADD CHECK (NOT recovered OR exit IS NOT NULL);
GRANT UPDATE(lost_at,recovered) ON runtime.run_attempts TO af_runtime;

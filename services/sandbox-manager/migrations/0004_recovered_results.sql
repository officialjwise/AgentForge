-- A result that is known only after the worker had lost the process (ADR-0054). New columns only.
ALTER TABLE runtime.run_attempts
 -- When the broker lost the attempt for the last time. A result counts only if the worker came back in time.
 ADD lost_at timestamptz,
 ADD recovered boolean NOT NULL DEFAULT false,
 -- The start of the machine that was asked to run it.
 ADD boot_id text CHECK (char_length(boot_id) BETWEEN 1 AND 64),
 ADD CHECK (NOT recovered OR exit IS NOT NULL);
GRANT UPDATE(lost_at,recovered,boot_id) ON runtime.run_attempts TO af_runtime;

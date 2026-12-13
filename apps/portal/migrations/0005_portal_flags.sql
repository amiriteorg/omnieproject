-- Switches the Worker sets for the operator to see and clear (W4c). The one in use: `ms_suspensions_paused`, set by the 24-hour check
-- when one run reaches its cap of suspensions. Many refusals at once point at something other than the people (consent withdrawn, a
-- change of scope), so the check stops suspending anyone until the operator has looked and deleted the row. Access still ends 48
-- hours after a grant's last successful check (admission), so the pause fails closed.
CREATE TABLE portal_flags (
  name   TEXT PRIMARY KEY CHECK (name IN ('ms_suspensions_paused')),
  set_at INTEGER NOT NULL
) STRICT;

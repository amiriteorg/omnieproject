# W7: where the portal's log lines go, and who hears when the 24-hour check fails

A plan for two of ADR-0009's open W7 items, written before any code or Cloudflare setting. It needs the owner's decision.

## The gap

- **What the ADR promises** (decision 4, "Logging"):
  - the portal's own log lines are kept 90 days. The ADR cites plan §6.4 for this, but §6.4 asks only that security logs
    keep the metadata they need, and names no period. The 90 days are the ADR's own choice, so the owner can change them;
  - Cloudflare's own request and invocation logs are off.
- **What is built:**
  - `src/log.ts` writes each line with `console.log`: IDs, the event, its result, a count, the time and a truncated address.
  - `wrangler.jsonc` has `"observability": { "enabled": false }`, and Logpush is unconfigured.
- **The gap: nothing keeps those lines.** Cloudflare's real-time logs page says "Real-time logs does not store Workers Logs":
  - with observability off and no Logpush, a line can be seen only live (`wrangler tail`, or the dashboard while it is open);
  - it is then gone.
  - The 90 days are not met today. (That nothing else stores the output is an inference from Cloudflare's pages, which
    don't say so in as many words.)
- **The same gap hides the 24-hour check:**
  - **What it writes:** `ms_check_*` counts every hour (`src/refresh-check.ts`).
  - **What is set when many people are suspended at once:** the `ms_suspensions_paused` flag. It stays until the operator clears it.
  - **What happens on an error:** the scheduled handler throws (`src/index.ts`), but only on an error. A run that sets the flag,
    or leaves grants due, ends without one: it only logs (`ms_check_suspensions_paused`, `ms_check_left` with `failed`).
  - **Who hears:** nobody. In the meantime admission ends a person's access 48 hours after their grant's last good
    check. It fails closed, but people lose access before anyone knows why.
- **And the operator can't reach the deployed database:**
  - the operator's recovery works on the local D1 only, and the script refuses `--remote`;
  - nothing reads anything back from the deployed D1;
  - **nothing clears the flag at all.** Only a test deletes it. The "until the operator clears it" in the W4 plan has no
    procedure or tool yet, so one must be built, as a logged step.

## What Cloudflare offers (read 2026-12-13, developers.cloudflare.com)

- **Workers Logs** (`observability.enabled`):
  - Invocation logs (the per-request record) can be turned off with `"logs": { "invocation_logs": false }`, keeping the
    Worker's own `console.log` lines.
  - Logs are kept at most 7 days.
  - They follow the account's Customer Metadata Boundary if one is set. Otherwise they "may be stored in Cloudflare's
    core data centers globally".
- **Alerts:**
  - **Workers Issues:** reports uncaught exceptions, failed invocations, `5xx` answers and error-level console lines,
    and can send them to a webhook, chat or incident tool.
  - **Monitors:** alert on custom log queries.
  - Both sit on Workers Logs. The account-level notification list has no Worker-error or Cron-failure notification.
- **Logpush, Workers Trace Events** (Workers Paid plan):
  - **What it sends:** each invocation's `Logs` (console lines), `Exceptions` and `Outcome`, to R2 among others.
  - **Choosing fields:** a job chooses its `field_names`.
  - **Not confirmed by the docs:**
    - that leaving out `Event` (the request's details) is supported, although the field list implies it;
    - whether the R2 bucket can be in the EU jurisdiction.
- **D1 from the operator's machine:**
  - `wrangler d1 execute --remote` works with an API token holding D1 Read or D1 Edit.
  - Which of the two the command needs wasn't stated.

## Options for keeping the lines 90 days

1. **Into D1 itself:**
   - **How:** `log()` also inserts each line into a `portal_log` table, through `ctx.waitUntil`. The hourly cron deletes
     rows older than 90 days.
   - **For:** the lines stay in the EU jurisdiction with everything else, can be tested locally, and need no Cloudflare
     setting.
   - **Against:**
     - a D1 write on every logged request;
     - a write that fails with the database is lost in the very outage the log should show;
     - `log()` takes no request context today, so every caller changes to pass one;
     - the database the logs describe is also where they are kept, so anyone who can write to D1 can edit them.
2. **Logpush to an EU R2 bucket:**
   - **How:** only `Logs`, `Exceptions`, `Outcome`, `ScriptName` and `EventTimestampMs`. Then R2 lifecycle deletion at
     90 days.
   - **For:** no load on D1, and the Worker has no binding to the bucket, so it can't change what was pushed.
   - **Against:**
     - the two points the docs left open must be confirmed first: leaving `Event` out, and an EU bucket;
     - it needs Workers Paid, a cost to approve;
     - it gives no alerts on its own;
     - the lines themselves (user and organization IDs, truncated addresses, as decision 4 allows) pass through Cloudflare's
       log pipeline;
     - anyone holding an R2 token for the bucket can delete or replace objects. A retention lock on the bucket would prevent
       that, if R2 offers one (not checked).
3. **Workers Logs with invocation logs off:** it gives alerts (Issues, Monitors), but 7 days, not 90, and global storage
   unless the account has a Customer Metadata Boundary.

## Options for hearing about the check

- **A. Workers Issues on exceptions:**
  - **How:** Workers Logs on, invocation logs off. The scheduled handler already throws on errors. The check would also
    throw when the pause flag is set and when grants are left due after a run.
  - **Needs:** option 3's storage terms, for the Worker's own lines.
- **B. A daily status the operator pulls:**
  - **How:** a script like `operator-recovery.ts` reads the last runs' counts and the flag with
    `wrangler d1 execute --remote`, using a D1 Read token kept in the operator's keychain.
  - **For:** no Cloudflare logging at all.
  - **Against:** someone must run it. Needs a `check_runs` table (one row per run: the counts, no IDs, 90 days).
- **C. Email:** the Worker mails the operator when the flag is set or a run fails. It waits on COMP-001's email provider.
- **D. A heartbeat:**
  - **How:** after each run that ends with no errors and no grants left due, the Worker calls an outside monitor's URL.
    The monitor alerts when the calls stop.
  - **For:**
    - it is the only option that also sees a cron that never runs (a broken deploy, a removed trigger);
    - the call carries nothing about anyone.
  - **Against:** a new outside service, which the owner approves like any subprocessor.

## Recommendation

- **Keeping the logs:** option 2 (Logpush to an EU R2 bucket) for the 90 days. It is the only option that meets both
  "kept 90 days" and "Cloudflare's request logs off" without loading D1 or letting the Worker edit its own record.
  This rests on the two points the docs left open, and on approving Workers Paid. Confirm both first. If either fails,
  fall back to option 1.
- **Alerts:** B now, D if the owner accepts an outside monitor, and C once COMP-001 brings email.
  - **B:** the `check_runs` table and the status script are local work that can be built and tested before W7. B alone
    is weak: access ends after 48 hours, so it must be run at least daily.
  - **Why not A:** decision 4 turned Cloudflare's logs off because they would carry paths and addresses. Invocation logs
    off removes that reason. But A would still keep the Worker's lines where Cloudflare says they "may be stored" globally,
    unless the account has a Customer Metadata Boundary. Whether this account can have one wasn't checked.
- **Reaching the deployed D1:**
  - **Tokens:** a separate API token per operator.
    - D1 Read for the status script.
    - D1 Edit only for clearing the flag and the operator's recovery.
  - **How far D1 Edit reaches:** from the permissions page, D1 tokens are granted per account, not per database. So an
    Edit token can run any SQL on every D1 database in the account: sessions, sealed grants, everything.
    - It should be made for a case and revoked after it, not held standing.
    - Whether Cloudflare can give a token an expiry, or limit it to one database, is to be confirmed.
  - **Keeping the tokens:** each is given through the secure prompt and kept in the operator's keychain. That protects
    the token, not what it can do.
  - **The scripts:** they get a `--remote` flag that never applies migrations, since migrations stay a reviewed deploy step.
  - **Still to be built:** a script to clear the flag, which logs who cleared it and why.

## For the owner to decide

1. How long the log lines are kept (90 days now, or 7 if option 3 is enough), and where: option 1, 2 or 3.
2. Which alerts: Cloudflare's (A), pulled (B), a heartbeat to an outside monitor (D), and email (C) once it exists.
3. Who holds the operator's D1 tokens, and whether D1 Edit is given to anyone before the first real case.

Nothing here changes code or any Cloudflare setting. What is chosen is built as its own reviewed step before W7.

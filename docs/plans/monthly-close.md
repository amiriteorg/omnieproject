# Månedsafslutning: the monthly close

The design of the monthly close (master plan §3.1 "Monthly close", FIN-008, §5.4 `monthly_snapshot`), chosen by the owner.
[ADR-0002](../decisions/0002-live-reads-no-parallel-database.md) decision 6 binds it. A close records Omnie's own figures and
decisions. From e-conomic it keeps only a source fingerprint, never amounts, until e-conomic consents (D-5).

## What the person does

- **Closing a month:** Projekter → Afslut måned, on the line under the list's tabs.
  - **Which months:** the month just ended (the default) or this month, no other. A close keeps the figures as they stand now,
    so a month further back would keep today's figures under its name (the review of #50). A month still to come is refused
    by closes.rs too.
  - **The confirmation** says plainly that a close keeps the figures as they stand now, with today's date, under the month
    chosen. It also says what is kept, that only a keyed fingerprint is kept from e-conomic, and that a close can't be changed
    or deleted in Omnie. The web build adds that clearing your files on signing out removes the closes too.
  - **When it is offered:** only once the budget edits and the commitments, which a close reads, are read, or known not to be
    readable (then those figures are kept as missing, with why).
  - **Reading e-conomic:** for each paired project, one after another (the rate limit), from 2000-01-01 to the month's last
    day. A user starting a close is the read's reason (ADR-0002 decision 4).
- **Closing a month again** is a restatement. The dialog asks it in its own words and says it keeps today's figures for the
  month. A new close is kept, linked to the one it replaces (`restates`), and the earlier one stays unchanged. The newest close
  of a month is the one compared against.
- **On a project's page**, "Siden sidste månedsafslutning" compares the project against the last close, the newest close of
  the latest month closed, and says when that close was made.
  - It shows the expected cost, contribution and ratio at the close, now, and the change.
  - The change in expected cost is split into what Omnie can attribute (see "The split" below).
  - It says when the close was made with an older version of the calculation, or with a newer one than this app knows (its
    figures may be worked out by a rule this version doesn't have).
  - A project that wasn't in the close says so.
  - "Sammenlign med e-conomic" reads e-conomic again for the closed months, recomputes the fingerprint by the close's own
    calculation version, and says whether e-conomic's figures for the period are unchanged or have changed since the close.
    When they have, it says that a new close of the month would keep the figures as they stand today. A result is shown only
    for the close it was made against, so another tab's restatement never inherits it.
- **On the list**, a project whose expected contribution is worse than at the last close says by how much, under its status.
  It sits beside the expected-loss note, and the sort is unchanged.

## What a close keeps, and what it doesn't

Per project on the list, each figure is known (an exact decimal) or missing with a reason code. A missing figure is never
stored as 0 (FIN-011).

| Kept | Where it comes from |
|---|---|
| key, number | the list |
| expected cost, contribution, ratio | Hvor ender vi? (lib/forecast.ts), only where e-conomic's booked cost didn't set it |
| budget in all, and the budget edits within it | the Budgetark and Omnie's budget edits |
| each cost line's budget, by a 16-hex hash of the line's number and name | the Budgetark and Omnie's budget edits |
| approved revenue | the Budgetark |
| what is on order, in all and by line (by the same hash) | Omnie's commitments |
| e-conomic: a keyed fingerprint (`scheme`, `keyId`, `mac`, `count`), or why not read | computed from e-conomic's figures, which are then dropped |
| when it was made, and the calculation version (`CALCULATION`, lib/closes.ts) | the clock; no person's name or email |

Not kept:

- e-conomic's cost to date, cost types, invoicing or invoice count, in any form that can be read back as an amount.
- The status. The list works it out from e-conomic's cost to date, and beside the budget kept it would bound that amount (the
  review of #50). The list's marker uses the expected contribution, Omnie's own.
- Project names and line names. Lines are named by a hash, which is all the split needs.
- The sheet's own cost to date and months.

**Version 2 (2026-12-27).** A project closed in e-conomic ends at what it cost (`isClosed`, lib/forecast.ts). It is kept at the
sheet's own cost to date where e-conomic says the same, and is otherwise missing as below. No other project's figures changed, so
only a closed one says its close was made with an older calculation (`movedSince`). The fingerprint's rule is version 1's.

**The forecast set by e-conomic.** Hvor ender vi? never ends below what e-conomic has booked. Where that floor sets the
expected cost, the cost would be e-conomic's own amount, and the floor case adds only Omnie's commitments to it. So the
forecast is worked out a second time without e-conomic's figure. Where the two differ, the expected cost, contribution and
ratio are kept as missing, `economic-figure`.

**What a kept forecast says about e-conomic's cost.** It is accepted, and said plainly:

- A kept expected cost is an upper bound on e-conomic's booked cost at the close: the forecast was the same without e-conomic's
  figure, so the booked cost was at most the expected cost.
- `economic-figure` says the opposite: e-conomic's booked cost was above Omnie's own forecast.
- Neither is an amount, and neither can be had back as one: no stored figure, alone or with the others, gives e-conomic's cost.
- Why the forecast is kept although it bounds e-conomic's cost, while the status was dropped: the forecast is Omnie's own
  approved figure, which ADR-0002 decision 6 names as what a close records ("approved forecast, EAC assumptions"); the status is
  not one of those, and the list works it out from e-conomic's cost to date. The owner may revisit this (the second review of
  #50 recorded it as the coordinator's decision for now).

**Budget edits not read.** Where the budget edits (the office's, or this computer's budget-edits.json) can't be read, the budget, the edits and the forecast they go into are kept
as missing with its code. They are never kept as the sheet's alone with the edits as 0.

## The fingerprint

- **Input:** the project's e-conomic read from 2000-01-01 to the closed month's last day (`economic_project`, the read the
  project page's Fra e-conomic makes). That covers the closed month and every month before it, and nothing after.
  e-conomic's running totals to today, which change every month by design, are never fingerprinted.
- **Values:**
  - each cost type's amount, keyed by its number and never its name (a person may rename a type), and left out where it is
    0 (a posting and its reversal add nothing, so a source listing or not listing such a type never reads as a change);
  - the total;
  - net invoiced;
  - the invoice count.
- **Normalizing:** each amount is written as an exact plain decimal, so "1200.50" and "1200.5" are one value. The cost lines
  are sorted.
- **Signing:** the JSON array `["omnie-close-fingerprint/<version>", period, currency, ...values]` is signed with HMAC-SHA256
  under this installation's key. The close keeps the scheme (`hmac-sha256/1`), the key's id (`keyId`, never the key), the MAC and how many
  values went in.
  - **Where it runs (#62):** on the desktop, in Rust (`closes_fingerprint`, with `ring`): the page sends the month, the currency,
    the values and the calculation version, and gets the fingerprint back, never the key. It learns the key's id alone
    (`closes_key_id`), which every fingerprint names anyway, before it reads e-conomic, so a recheck without the key reads
    nothing. In the web build, in the page with Web Crypto, under the key in its own file: there is no boundary between the page
    and its storage there.
  - Both write the same text byte for byte, so a close compares wherever it was made; a known answer is checked in both
    languages (`closes.test.ts` and `closes.rs`).
- **The calculation version** chooses the values rule as well as the label. Version 1 is the rule as it stands (nothing was
  released before it). A later rule is a new version, kept beside the old, so a close is always rechecked by its own rule. A
  close made by a newer Omnie than this one isn't rechecked here, and the page says so.
- **"Not read":** kept, with a reason, where e-conomic wasn't read in full:
  - the connection doesn't give both costs and invoicing (`economic-partial`);
  - the read failed (its code);
  - the answer covered other days (`economic-period`);
  - the key couldn't be read or kept (`closes-key-unavailable`, `closes-key-unreadable`).
- **Why not Connect's own fingerprint:** Connect's `cost-totals` answer carries one (entry count, highest entry number, hash).
  The page's read drops it today, and it covers costs only, not invoicing. Carrying it through `omnie-core`'s
  `project_figures` would make detection finer (an entry moved between cost types with the same totals). It is left for a
  later change.

**Why the hash is keyed.** A plain SHA-256 over a handful of amounts can be worked back to them by trying amounts: few values,
each a whole number of øre in a plausible range. A file holding such hashes would in effect keep e-conomic's figures, which
ADR-0002 decision 6 rules out. Under a secret key, trying amounts gets nowhere without the key, so the key is kept apart from
the closes:

- **The key:** 32 random bytes and a random 8-byte id, made on this computer the first time a close needs one, and never
  replaced. It never goes into the closes' files, and nothing sends it. On the desktop it is made in Rust from the operating
  system's random source and never reaches the webview (#62), so a script in the page couldn't take it or put one of its own in
  its place; in the web build the page makes it from the browser's random bytes.
- **Desktop:** the operating system's keychain on macOS and Windows (service `dk.omnie.project`, entry
  `closes-fingerprint-key`), through `keyring-core` itself, the store the AI provider keys use. It doesn't go through
  omnie-ai's helper, which serves provider keys and lives in a crate that sends. On Linux the store is the kernel's keyutils,
  which forgets at a reboot and would leave every earlier fingerprint uncomparable. So there, and where no keychain opens, the
  key is its own file, `closes.key`, beside the settings (mode 0600, through `write_private`). A locked or refused keychain
  makes no second key: the close keeps "not read" with `closes-key-unavailable`. "No keychain" means only that no store opens on
  this system. Any error at run time (a locked keychain, a cancelled unlock: the Apple and Windows stores report those as a
  platform failure) is the keychain refusing, never a reason to use the file. Nor is an empty keychain (#62): where a store
  opened, `closes.key` is never read, so a file put beside the settings is never the key, and the close makes one in the
  keychain. Where the key is the file (Linux, no keychain, and the web build), whoever can write the settings folder could put
  one there.
- **Two copies of the app at once** (there is no single-instance lock):
  - **The file** is never replaced: the key is written whole to a temporary file of the process's own (removed on every path,
    a failed write too) and linked to `closes.key`, which fails where one is already there, and then that one is read and used.
    On a filesystem without hard links (FAT, exFAT, some network shares) `closes.key` is made new where none is (`create_new`,
    0600), written and synced; another copy reading it half-written finds it unreadable, a refusal, never a reason for a
    second key. A crash part way leaves it unreadable for good; nothing deletes it, and the desktop's words say it is
    closes.key in the settings folder and that a half-written one was never used and can be moved aside for a new one.
  - **The keychain** has no "only where none is": both copies may keep their key, and the last write stays. Each reads the key
    back after keeping it and uses what is stored, so in nearly every case both use the one that stayed. In the narrow case
    where one copy makes a close before the other's key lands, that close's fingerprints were made with a key that is no
    longer kept: comparing them says "kan ikke sammenlignes", never "ændret". That is accepted as residual risk.
- **Web build:** its own file in OPFS, `closes.key`, beside the closes' files, by the same rules as the other records.
- **On the portal** (ADR-0010 amendment 7, 2026-12-26): the closes and the key are the organization's records, so every
  office computer compares under the same key. The first close makes the key; where two are made at once, the second is
  refused and the first one is used. A close made by a computer on its own keeps its own key, and one offered to the office
  is compared only where that key is.
- **Comparing:** only a fingerprint with the scheme `hmac-sha256/1` under the key this computer has. With no key (a new
  computer, a cleared keychain) or another key, the page says "kan ikke sammenlignes: nøglen til fingeraftrykket findes ikke
  på denne computer", never "ændret". A fingerprint is always keyed: plain ones existed only inside the unreleased change that
  keyed them, so nothing reads one.

**Open questions about Connect** (asked by the review of #50). The contract (`packages/connect-client/src/contract.ts`) says
only that a figure endpoint takes inclusive business dates of any length. Connect's code isn't in this repository, and the
checkout at hand isn't it, so these can't be answered here:

- What Connect does with an end date in the past, or in the future. Closing this month reads to its last day, which is still
  to come.
- Whether its invoice count honours the end date.
- Whether it lists a cost type at 0 after a posting and its reversal. The fingerprint leaves such lines out, so the answer no
  longer matters to it.

A close of this month, made before the month ends, will read as changed later as the rest of the month is booked. That follows
from keeping the figures as they stood when it was made.

## The split

The change in expected cost is split in turn, each step worked out live on today's figures:

1. **Budget revised:** the forecast now, less the same forecast with the line budgets as the close kept them (matched by the
   line's hash). A line the close didn't have counts at a budget of 0.
2. **Commitments changed:** less the same, also with what was on order at the close.
3. **e-conomic and other:** the rest, from that to the close's own figure. It holds cost booked since, in e-conomic or in the
   sheet, and lines renamed or gone.

The three add up to the change. Where the close didn't keep the forecast, the first two are still worked out and the rest
says it can't be. No e-conomic amount is shown on its own beyond what the page already shows live.

## Where it is kept

Like the commitments and the crew plan, on this computer only:

- **One file per month** closed, `closes-2026-11.json`: the month's close and its restatements, each file by the same rules.
- **The limit:** a month's file holds at most 30 closes (`MAX_CLOSES`), a cap a file can hold. 30 closes of 200 projects of 60
  lines are 14.4 MB against 16 MiB (the test `as_many_closes_as_the_cap_allows_fit_one_file`), so 360 closes a year at that
  size. A portfolio much larger than that fills a month's file sooner; the save is then refused, and the error says the limit.
  Nothing kept is ever dropped.
- **What the app reads:** this month's file and the 23 before, each on its own. The dialog offers only the last two months, and
  the last close is the newest of them. Earlier months stay kept, unread until a view of the history needs them.
- **A month's file holds the closes of the month its name says**; one holding another month's is unreadable, never read as
  that month's.
- **Desktop:** the month files beside the settings, mode 0600 through `write_private`.
- **Web build:** OPFS, by the same rules (`crates/omnie-local/src/closes.rs`, through `omnie-wasm`).
- **A file only grows:**
  - a save adds one close to its month's file;
  - a save made from an older revision is refused (`closes-changed`);
  - one that would change or drop a close kept is refused (`closes-immutable`);
  - a restatement must name the newest close of its month (`close-not-newest`).
- **A corrupt file** is left untouched, and a banner names it (`closes-2026-10.json`). The other months are still used: one
  file that can't be read hides no other. Where a month later than the close compared against can't be read, the comparison
  and the list's note say so ("Afslutningen af november 2026 kan ikke læses, så der sammenlignes med oktober 2026"). A month
  whose file can't be read is refused in the close dialog at once, naming the file, before anything is read from e-conomic.
- **Never sent anywhere:** not to an AI or MCP, e-conomic, Omnie Connect or the portal. Tests hold that no other module, in
  Rust or the webview, names the closes, their files, their key or the app state's fields that hold them.

# Månedsafslutning: the monthly close

The design of the monthly close (master plan §3.1 "Monthly close", FIN-008, §5.4 `monthly_snapshot`), chosen by the owner.
[ADR-0002](../decisions/0002-live-reads-no-parallel-database.md) decision 6 binds it. A close records Omnie's own figures and
decisions. From e-conomic it keeps only a source fingerprint, never amounts, until e-conomic consents (D-5).

## What the person does

- **Closing a month:** Projekter → Afslut måned.
  - The month is chosen in the dialog: the one just ended unless another is chosen; this month at the latest. A month still to
    come is never offered, and closes.rs refuses one.
  - The dialog says what is kept, that only a fingerprint is kept from e-conomic, and that a close can't be changed or deleted.
  - e-conomic is then read for each paired project, one after another (the rate limit), from 2000-01-01 to the month's last day.
    A user starting a close is the read's reason (ADR-0002 decision 4).
- **Closing a month again** is a restatement. The dialog asks it in its own words. A new close is kept, linked to the one it
  replaces (`restates`), and the earlier one stays unchanged. The newest close of a month is the one compared against.
- **On a project's page**, "Siden sidste månedsafslutning" compares the project against the last close, the newest close of
  the latest month closed.
  - It shows the expected cost, contribution and ratio at the close, now, and the change.
  - The change in expected cost is split into what Omnie can attribute (see "The split" below).
  - A project that wasn't in the close says so.
  - "Sammenlign med e-conomic" reads e-conomic again for the closed months, recomputes the fingerprint, and says whether
    e-conomic's figures for the period are unchanged or have changed since the close. When they have changed, it points to
    closing the month again.
- **On the list**, a project whose expected contribution is worse than at the last close says by how much, under its status.
  It sits beside the expected-loss note, and the sort is unchanged.

## What a close keeps, and what it doesn't

Per project on the list, each figure is known (an exact decimal) or missing with a reason code. A missing figure is never
stored as 0 (FIN-011).

| Kept | Where it comes from |
|---|---|
| key, number, status | the list |
| expected cost, contribution, ratio | Hvor ender vi? (lib/forecast.ts), only where e-conomic's booked cost didn't set it |
| budget in all and line by line, and the budget edits within it | the Budgetark and Omnie's budget edits |
| approved revenue | the Budgetark |
| what is on order, in all and by line | Omnie's commitments |
| e-conomic: a SHA-256 and a count, or why not read | computed from e-conomic's figures, which are then dropped |
| when it was made, and the calculation version (`CALCULATION`, lib/closes.ts) | the clock; no person's name or email |

Not kept:

- e-conomic's cost to date, cost types, invoicing or invoice count, in any form that can be read back as an amount.
- Project names.
- The sheet's own cost to date and months.

**The forecast set by e-conomic.** Hvor ender vi? never ends below what e-conomic has booked. Where that floor sets the
expected cost, the cost would be e-conomic's own amount, and the floor case adds only Omnie's commitments to it. So the
forecast is worked out a second time without e-conomic's figure. Where the two differ, the expected cost, contribution and
ratio are kept as missing, `economic-figure`. Where they agree, the stored cost tells only that e-conomic's booked cost is at
most that figure.

## The fingerprint

- **Input:** the project's e-conomic read from 2000-01-01 to the closed month's last day (`economic_project`, the read the
  project page's Fra e-conomic makes). That covers the closed month and every month before it, and nothing after.
  e-conomic's running totals to today, which change every month by design, are never fingerprinted.
- **Values:**
  - each cost type's amount, keyed by its number and never its name (a person may rename a type);
  - the total;
  - net invoiced;
  - the invoice count.
- **Normalizing:** each amount is written as an exact plain decimal, so "1200.50" and "1200.5" are one value. The cost lines
  are sorted.
- **Hashing:** the JSON array `["omnie-close-fingerprint/1", period, currency, ...values]` is signed with HMAC-SHA256 (Web
  Crypto) under this installation's key. The close keeps the scheme (`hmac-sha256/1`), the key's id, the MAC and how many
  values went in.
- **"Not read":** kept, with a reason, where e-conomic wasn't read in full:
  - the connection doesn't give both costs and invoicing (`economic-partial`);
  - the read failed (its code);
  - the answer covered other days (`economic-period`).
- **Why not Connect's own fingerprint:** Connect's `cost-totals` answer carries one (entry count, highest entry number, hash).
  The page's read drops it today, and it covers costs only, not invoicing. Carrying it through `omnie-core`'s
  `project_figures` would make detection finer (an entry moved between cost types with the same totals). It is left for a
  later change.

**Why the hash is keyed.** A plain SHA-256 over a handful of amounts can be worked back to them by trying amounts: few values,
each a whole number of øre in a plausible range. A file holding such hashes would in effect keep e-conomic's figures, which
ADR-0002 decision 6 rules out. Under a secret key, trying amounts gets nowhere without the key, so the key is kept apart from
the closes:

- **The key:** 32 random bytes and a random 8-byte id, made on this computer the first time a close needs one, and never
  replaced. It never goes into closes.json, and nothing sends it.
- **Desktop:** the operating system's keychain on macOS and Windows (service `dk.omnie.project`, entry
  `closes-fingerprint-key`), through `keyring-core` itself, the store the AI provider keys use. It doesn't go through
  omnie-ai's helper, which serves provider keys and lives in a crate that sends. On Linux the store is the kernel's keyutils,
  which forgets at a reboot and would leave every earlier fingerprint uncomparable. So there, and where no keychain opens, the
  key is its own file, `closes.key`, beside the settings (mode 0600, through `write_private`). A locked or refused keychain
  makes no second key: the close keeps "not read" with `closes-key-unavailable`.
- **Web build:** its own file in OPFS, `closes.key`, beside closes.json, by the same rules as the other records.
- **Comparing:** only a fingerprint with the scheme `hmac-sha256/1` under the key this computer has. With no key (a new
  computer, a cleared keychain), another key, or a plain fingerprint from before they were keyed, the page says "kan ikke
  sammenlignes: nøglen til fingerprintet findes ikke på denne computer", never "ændret".

## The split

The change in expected cost is split in turn, each step worked out live on today's figures:

1. **Budget revised:** the forecast now, less the same forecast with the line budgets as the close kept them. A line the
   close didn't have counts at a budget of 0.
2. **Commitments changed:** less the same, also with what was on order at the close.
3. **e-conomic and other:** the rest, from that to the close's own figure. It holds cost booked since, in e-conomic or in the
   sheet, and lines renamed or gone.

The three add up to the change. Where the close didn't keep the forecast, the first two are still worked out and the rest
says it can't be. No e-conomic amount is shown on its own beyond what the page already shows live.

## Where it is kept

Like the commitments and the crew plan, on this computer only:

- **Desktop:** `closes.json` beside the settings, mode 0600 through `write_private`, and 16 MiB at most.
- **Web build:** OPFS, by the same rules (`crates/omnie-local/src/closes.rs`, through `omnie-wasm`).
- **The file only grows:**
  - a save adds one close;
  - a save made from an older revision is refused (`closes-changed`);
  - one that would change or drop a close kept is refused (`closes-immutable`);
  - a restatement must name the newest close of its month (`close-not-newest`).
- **A corrupt file** is left untouched, and a banner says so.
- **Never sent anywhere:** not to an AI or MCP, e-conomic, Omnie Connect or the portal. Tests hold that no other module, in
  Rust or the webview, names the closes.

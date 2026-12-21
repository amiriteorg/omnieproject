import type { OrganizationSettings, PaidFrom } from "@omnie/finance";
import type { DesktopUi } from "@omnie/localization";
import { useCallback, useEffect, useRef, useState } from "react";
import { LINK } from "../components/page.tsx";
import { Reading } from "../components/panel.tsx";
import { Segment, Segmented } from "../components/segmented.tsx";
import { Row } from "../components/setting-row.tsx";
import { readOrgSettings, type SettingsRead, saveOrgSettings } from "../lib/org-settings.ts";
import { MAC } from "../lib/platform.ts";
import { mayWrite, type Records } from "../lib/records.ts";
import { cn } from "../lib/utils.ts";
import { failureText } from "./calculation-editor.tsx";

// Indstillinger › Arbejdsgang (docs/plans/org-settings.md): how the organization works, for everyone in it, kept by its
// administrator and management; the office sees it as it is. "Betalt": whose word counts where e-conomic and a mark made
// in Omnie disagree (the owner, 2026-12-21: "both but default e-conomic"). A choice is kept as it is pressed, with Fortryd
// (⌘Z), never a form to save.

type Said = { readonly text: string; readonly bad?: boolean; readonly undo?: OrganizationSettings };

export function Workflow({ t, records, role }: { t: DesktopUi; records: Records; role: string | null }) {
  const w = t.workflow;
  const [read, setRead] = useState<SettingsRead>({ state: "loading" });
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  const may = mayWrite(role, "settings");

  const reread = useCallback(async () => setRead(await readOrgSettings(records)), [records]);
  useEffect(() => {
    let alive = true;
    void readOrgSettings(records).then((got) => {
      if (alive) setRead(got);
    });
    return () => {
      alive = false;
    };
  }, [records]);

  /** Keeps `next`, saying `text`; `undo`, what it was, offered back with Fortryd. */
  const save = async (next: OrganizationSettings, text: string, undo?: OrganizationSettings) => {
    if (read.state !== "ready" || busy) return;
    setBusy(true);
    const got = await saveOrgSettings(records, read.head, next, w.recordTitle);
    setBusy(false);
    if (!got.ok) {
      const conflict = got.failure.code === "conflict";
      setSaid({ text: conflict ? w.conflict : failureText(t, got.failure, "settings"), bad: true });
      if (conflict) void reread();
      return;
    }
    setRead({ state: "ready", head: got.value.record, settings: next });
    setSaid(undo ? { text, undo } : { text });
  };
  const undo = () => {
    if (said?.undo) void save(said.undo, w.undone);
  };

  // ⌘Z (Ctrl+Z elsewhere) takes the last choice back, outside a field, while Fortryd is offered.
  const keys = useRef(undo);
  keys.current = undo;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const command = MAC ? e.metaKey : e.ctrlKey;
      const field = e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable], [role=menu]");
      if (command && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !field) {
        e.preventDefault();
        keys.current();
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  if (read.state === "loading") return <Reading>{w.reading}</Reading>;
  if (read.state === "failed") {
    return (
      <p className="banner critical m-0" role="alert">
        {failureText(t, read.failure, "settings")}{" "}
        <button type="button" className={LINK} onClick={() => void reread()}>
          {t.app.tryAgain}
        </button>
      </p>
    );
  }
  const s = read.settings;
  const choosePaid = (from: PaidFrom) => {
    if (from !== s.paid.from) void save({ ...s, paid: { from } }, w.saved[from], s);
  };

  return (
    <div className="workflow grid gap-4">
      <div className="divide-y divide-border">
        <Row label={w.paid} hint={w.paidHint}>
          <Segmented label={w.paid}>
            {(["economic", "manual"] as const).map((from) => (
              <Segment key={from} pressed={s.paid.from === from} disabled={!may || busy} onClick={() => choosePaid(from)}>
                {w.paidFrom[from]}
              </Segment>
            ))}
          </Segmented>
        </Row>
      </div>
      {may ? null : <p className="m-0 text-[12.5px] text-ink-3">{w.readOnly}</p>}
      {said ? (
        <p
          className={cn("workflow-said m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]", said.bad ? "text-bad" : "text-ink-2")}
          role={said.bad ? "alert" : "status"}
        >
          {said.text}
          {said.undo ? (
            <button type="button" className={LINK} onClick={undo} disabled={busy}>
              {w.undo}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

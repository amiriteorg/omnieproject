import type { ResponsibleChange } from "@omnie/finance";
import { type DesktopUi, fill } from "@omnie/localization";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Icon } from "../icons.tsx";
import { choices, notKept, personName, type Responsibles } from "../lib/responsible.ts";
import { cn } from "../lib/utils.ts";

// Who runs a project and who sold it, under its name: a sign and a name each, chosen where it stands by who may.

const NO_ONE = "-";
const CHIP =
  "responsible-chip inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 text-body text-ink pointer-coarse:h-[44px] pointer-coarse:px-3.5";

export function ResponsibleChips({ t, who, project, className }: { t: DesktopUi; who: Responsibles; project: string; className?: string }) {
  const w = t.responsible;
  const [wrong, setWrong] = useState<string | null>(null);
  const manager = who.manager(project);
  const seller = who.seller(project);
  const chip = (role: "manager" | "seller", person: string | null, about: string | null) => {
    const name = person === null ? null : personName(who.people, person, w.gone);
    const label = w[role];
    const sign = <Icon name={role === "manager" ? "crew" : "quote"} size={14} className="flex-none text-ink-3!" />;
    if (!who.may) {
      return name === null ? null : (
        <span key={role} className={CHIP} title={label}>
          {sign}
          <span className="sr-only">{label}: </span>
          <span className="truncate">{name}</span>
        </span>
      );
    }
    const change = (to: string): ResponsibleChange => ({ of: "project", project, role, person: to === NO_ONE ? null : to });
    return (
      <Select
        key={role}
        value={person ?? NO_ONE}
        onValueChange={(to) => void who.set(change(to)).then((failure) => setWrong(failure === null ? null : notKept(t, failure)))}
      >
        <SelectTrigger
          aria-label={fill(w.chosen, { role: label, name: name ?? w.none })}
          title={about ?? label}
          className={`${CHIP} w-auto cursor-pointer shadow-none hover:bg-hover ${name === null ? "border-dashed text-ink-3" : ""}`}
        >
          {sign}
          <SelectValue>{name ?? label}</SelectValue>
        </SelectTrigger>
        <SelectContent position="popper" align="start">
          {[...choices(who.people, [person], w.gone), { key: NO_ONE, name: w.none }].map((p) => (
            <SelectItem key={p.key} value={p.key} className="pointer-coarse:min-h-[44px]">
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  };
  return (
    <div className={cn("responsible flex min-w-0 flex-wrap items-center gap-1.5", className)}>
      {chip("manager", manager, null)}
      {chip("seller", seller?.person ?? null, seller?.fromQuote ? w.fromQuote : null)}
      {wrong ? (
        <span role="alert" className="text-bad text-note">
          {wrong}
        </span>
      ) : null}
    </div>
  );
}

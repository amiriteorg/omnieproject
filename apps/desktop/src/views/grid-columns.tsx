import type { DesktopUi } from "@omnie/localization";
import type { GridColumn } from "../components/grid.tsx";
import { tint } from "../components/tile.tsx";

// The columns more than one place's grid has, said and drawn the same in all of them.

/** A project's mark in its own colour. */
export function ProjectMark({ colour }: { colour: number | undefined }) {
  return <span aria-hidden="true" style={tint(colour)} className="size-[9px] shrink-0 rounded-full bg-[var(--tint)]" />;
}

/** The project a record is about: its number, and its name with its mark, whose words open the row. Both stay at the left. */
export function projectColumns<R>(
  t: DesktopUi,
  of: (row: R) => { readonly number: string | null; readonly name: string },
  colours: ReadonlyMap<string, number>,
  opens = true,
): GridColumn<R>[] {
  return [
    { key: "number", name: t.columns.number, kind: "text", width: 62, value: (r) => of(r).number },
    {
      key: "name",
      name: t.columns.name,
      kind: "text",
      width: 210,
      grow: true,
      opens,
      strong: true,
      value: (r) => of(r).name,
      cell: (r) => (
        <>
          {of(r).number === null ? null : <ProjectMark colour={colours.get(of(r).number ?? "")} />}
          <span className="truncate">{of(r).name}</span>
        </>
      ),
    },
  ];
}

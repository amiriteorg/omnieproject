import { type ProjectSearch, validateProjectSearch } from "./project-filters.ts";

// Saved project-list views: a viewer's own shortcuts, kept in this browser only. Storage can be missing or
// throw (private windows, blocked site data); the list then simply starts empty.

export interface SavedView {
  readonly name: string;
  readonly search: ProjectSearch;
}

const KEY = "omnie.projectViews";
const MAX = 12;

export function readViews(): SavedView[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (v): v is { name: string; search: Record<string, unknown> } =>
          typeof v?.name === "string" && typeof v?.search === "object" && v.search !== null,
      )
      .slice(0, MAX)
      .map((v) => ({ name: v.name.slice(0, 40), search: validateProjectSearch(v.search) }));
  } catch {
    return [];
  }
}

export function writeViews(views: readonly SavedView[]): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(views.slice(0, MAX)));
  } catch {
    // Not remembered; the view still applies now.
  }
}

// A view with the same name is replaced; the newest comes first.
export function addView(views: readonly SavedView[], view: SavedView): SavedView[] {
  return [view, ...views.filter((v) => v.name !== view.name)].slice(0, MAX);
}

export const sameSearch = (a: ProjectSearch, b: ProjectSearch) =>
  JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

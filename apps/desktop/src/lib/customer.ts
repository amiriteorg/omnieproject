import type { Customer, Records } from "./records.ts";

// Who an offer is to, kept beside its calculation (ADR-0010 amendment 2) as it is typed: no button to remember. What a
// colleague wrote meanwhile is never written over unseen, and what is blanked is gone for good.

export interface CustomerState {
  readonly text: string;
  readonly status: /** Being read. */
    | "reading"
    /** As the store has it. */
    | "kept"
    | "keeping"
    /** Typed before the calculation is saved: kept with it. */
    | "with-calculation"
    /** Someone else wrote theirs meanwhile: `theirs` says what, and the person chooses. */
    | "theirs"
    /** Not kept: the store couldn't be reached. It is tried again at the next letter. */
    | "failed"
    /** The person may read calculations, not write them: only on the page. */
    | "only-here";
  readonly theirs: Customer | null;
  /** Who kept it last, where someone has. */
  readonly byName: string | null;
}

/** How long typing rests before it is kept. */
export const REST = 700;
/** What was typed on calculations that have no record yet, or may not be written: by where they are opened. */
const typedHere = new Map<string, string>();

export class CustomerField {
  state: CustomerState = { text: "", status: "with-calculation", theirs: null, byName: null };
  private readonly records: Records | null;
  private readonly writes: boolean;
  private readonly draw: () => void;
  private place: string;
  private id: string | null = null;
  private revision = 0;
  /** As the store last had it. */
  private known = "";
  private timer: ReturnType<typeof setTimeout> | null = null;
  private work: Promise<void> = Promise.resolve();

  constructor(records: Records | null, writes: boolean, place: string, draw: () => void) {
    this.records = records;
    this.writes = writes;
    this.place = place;
    this.draw = draw;
    this.state = { ...this.state, text: typedHere.get(place) ?? "" };
  }
  private set(next: Partial<CustomerState>): void {
    this.state = { ...this.state, ...next };
    this.draw();
  }

  /** The calculation has its record: what is kept there is read, or what was typed before it was saved is kept. */
  async on(id: string): Promise<void> {
    if (!this.records || this.id === id) return;
    this.id = id;
    const typed = this.state.text;
    this.set({ status: "reading" });
    const got = await this.records.customer(id);
    if (!got.ok) return this.set({ status: this.writes ? "failed" : "only-here" });
    this.took(got.value);
    // Typed while it was read, or before there was a record: that is newest.
    const now = this.state.text !== typed ? this.state.text : typed;
    if (now !== "" && now !== this.known) this.type(now);
    else this.set({ text: this.known, status: this.writes || this.known !== "" ? "kept" : "only-here" });
  }
  private took(customer: Customer): void {
    this.revision = customer.revision;
    this.known = customer.text ?? "";
    this.state = { ...this.state, byName: customer.byName };
  }

  type(text: string): void {
    typedHere.set(this.id ?? this.place, text);
    if (this.id === null || !this.writes) {
      this.set({ text, status: this.writes ? "with-calculation" : "only-here" });
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.keep(), REST);
    this.set({ text, status: this.state.status === "theirs" ? "theirs" : "keeping" });
  }
  /** Keeps what is typed now, without waiting: the field was left, or the page is. */
  keep(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // One at a time, each from the revision before it.
    this.work = this.work.then(() => this.write());
    return this.work;
  }
  private async write(): Promise<void> {
    const { records, id } = this;
    const { text, status } = this.state;
    if (!records || id === null || !this.writes || status === "theirs" || status === "reading") return;
    if (text.trim() === this.known) return this.set({ status: "kept" });
    this.set({ status: "keeping" });
    const got = await records.keepCustomer(id, this.revision, text.trim() === "" ? null : text.trim());
    if (!got.ok) return this.set({ status: "failed" });
    if (!got.value.kept) {
      // Theirs is the same as this one's: nothing to choose between.
      if ((got.value.customer.text ?? "") === text.trim()) {
        this.took(got.value.customer);
        return this.set({ status: "kept" });
      }
      return this.set({ status: "theirs", theirs: got.value.customer });
    }
    this.took(got.value.customer);
    typedHere.delete(id);
    typedHere.delete(this.place);
    // Typed on while it was kept: kept again when that rests.
    this.set({ status: this.state.text.trim() === this.known ? "kept" : "keeping" });
  }

  /** Someone else's is taken, or this one is kept over it. */
  choose(theirs: boolean): Promise<void> {
    const other = this.state.theirs;
    if (!other) return Promise.resolve();
    this.took(other);
    if (theirs) {
      this.set({ text: this.known, status: "kept", theirs: null });
      return Promise.resolve();
    }
    this.set({ status: "keeping", theirs: null });
    return this.keep();
  }

  /** Blanks it, for good. An administrator may too, who writes no calculations. */
  async erase(): Promise<boolean> {
    if (!this.records || this.id === null) return false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.work;
    const got = await this.records.keepCustomer(this.id, this.revision, null);
    if (!got.ok) {
      this.set({ status: "failed" });
      return false;
    }
    if (!got.value.kept) {
      this.set({ status: "theirs", theirs: got.value.customer });
      return false;
    }
    this.took(got.value.customer);
    typedHere.delete(this.id);
    typedHere.delete(this.place);
    this.set({ text: "", status: this.writes ? "kept" : "only-here", theirs: null });
    return true;
  }
}

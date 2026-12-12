// A text box that writes to the URL as you type sees its own values come back a moment later, possibly after
// newer typing (the router navigates in a transition). Those echoes must not overwrite the box; anything
// else arriving (a saved view, a link, the back button) must.
export class EchoGuard {
  #sent: string[] = [];

  sent(value: string): void {
    this.#sent.push(value);
  }

  // True when the value comes from elsewhere and the box should take it. An echo is consumed together with
  // everything sent before it, so the same value arriving again later (back to it) counts as from elsewhere.
  external(value: string): boolean {
    // The newest value sent settles everything before it (the router may skip echoes in between); an older
    // value matches its first copy still waiting.
    const i = this.#sent.at(-1) === value ? this.#sent.length - 1 : this.#sent.indexOf(value);
    if (i < 0) {
      this.#sent = [];
      return true;
    }
    this.#sent = this.#sent.slice(i + 1);
    return false;
  }

  reset(): void {
    this.#sent = [];
  }
}

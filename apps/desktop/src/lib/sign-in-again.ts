// Signed out with something to save: the session has run out (twelve hours untouched, or a week) under an estimate left open
// over night. Saving it said "log ind igen", and the way there was to load the page again, which threw the estimate away. The
// person signs in where they are instead, and what they were saving is sent once more.
//
// The portal gives out none of the app's files to someone signed out, so the dialog and the passkey's library are loaded
// while there is a session (`signsInAs`).

import type { DesktopUi } from "@omnie/localization";
import { type Asking, asks } from "./ask-first.ts";
import type { Fetch } from "./web/records.ts";

/** Who the page is of, the organization it shows, and the words to ask them in. */
export interface PagePerson {
  readonly userId: string;
  readonly orgId: string;
  readonly words: DesktopUi["signedOut"];
}

let page: PagePerson | null = null;
let ready: (() => Promise<boolean>) | null = null;
let asking: Promise<boolean> | null = null;

/** The page's person, for the dialog. */
export const pagePerson = (): PagePerson | null => page;

/** Has the dialog ready for the page's person, until what it returns is called. */
export function signsInAs(
  person: PagePerson,
  load: () => Promise<Asking["Dialog"]> = () => import("../components/signed-out.tsx").then((m) => m.SignedOut),
): () => void {
  page = person;
  void load().then(
    (Dialog) => {
      const { title: text, action, cancel } = person.words;
      if (page === person) ready = () => asks({ question: { text, action, cancel }, Dialog });
    },
    () => undefined,
  );
  return () => {
    if (page === person) page = ready = null;
  };
}

/** Asks the person to sign in again: whether they have. One question, however many saves wait for it. */
export function signInAgain(): Promise<boolean> {
  if (asking) return asking;
  if (!ready) return Promise.resolve(false);
  asking = ready()
    .catch(() => false)
    .finally(() => {
      asking = null;
    });
  return asking;
}

/** Whether it is being asked now: the page is then not left. */
export const signingInAgain = (): boolean => asking !== null;

/** `fetcher` for what writes: refused because nobody is signed in any more, the person is asked to, and it is sent again. */
export const signedInFor =
  (fetcher: Fetch): Fetch =>
  async (url, init) => {
    const response = await fetcher(url, init);
    const writes = init.method !== undefined && init.method !== "GET";
    if (response.status !== 401 || !writes || !(await signInAgain())) return response;
    return fetcher(url, init);
  };

import { startAuthentication } from "@simplewebauthn/browser";
import type { Question } from "../lib/ask-first.ts";
import { pagePerson } from "../lib/sign-in-again.ts";
import { signInHere } from "../lib/web/portal.ts";
import { Asked } from "./asked.tsx";

/** Signing in again over the page as it stands (lib/sign-in-again.ts). */
export function SignedOut({ question, answer }: { question: Question; answer: (yes: boolean) => void }) {
  const person = pagePerson();
  return (
    <Asked
      title={question.text}
      {...(person ? { body: person.words.body } : {})}
      cancel={question.cancel}
      action={question.action}
      doing={person?.words.doing ?? question.action}
      close={() => answer(false)}
      run={async () => {
        // Gone with the page's person: nobody to sign in again.
        if (person) {
          try {
            await signInHere(person, (options) => startAuthentication({ optionsJSON: options as never }));
          } catch (e) {
            const { problem } = person.words;
            return problem[e as keyof typeof problem] ?? problem.unexpected;
          }
        }
        answer(person !== null);
        return null;
      }}
    />
  );
}

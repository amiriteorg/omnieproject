import { parted, type Question } from "../lib/ask-first.ts";
import { Asked } from "./asked.tsx";

/** A yes or a no (lib/ask-first.ts). */
export function AskedFirst({ question, answer }: { question: Question; answer: (yes: boolean) => void }) {
  const [title, body] = parted(question.text);
  return (
    <Asked
      title={title}
      {...(body === undefined ? {} : { body })}
      cancel={question.cancel}
      action={question.action}
      doing={question.action}
      close={() => answer(false)}
      run={async () => {
        answer(true);
        return null;
      }}
    />
  );
}

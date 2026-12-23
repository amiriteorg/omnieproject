import { type DesktopUi, fill, type Lang } from "@omnie/localization";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FIELD, FIELD_LABEL, PAYLOAD, SELECT } from "../components/page.tsx";
import { QuietButton } from "../components/panel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Icon } from "../icons.tsx";
import { type AiAnswer, type AiPreview, type AiSettings, api, errorCode } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";

/** What will be sent, and the answer, each under a hairline: a 14px/600 heading, then what it is. */
const STEP =
  "mt-4 border-border border-t pt-[14px] [&_h3]:m-0 [&_h3]:mt-[18px] [&_h3]:mb-[6px] [&_h3]:font-semibold [&_h3]:text-body [&_h3:first-child]:mt-0 [&_p]:m-0 [&_p]:mb-2";
const MONO = "font-mono text-note [overflow-wrap:anywhere]";
/** The question as asked, and the answer: plain text, its line breaks kept, at a reading measure. */
const ANSWER = "max-w-[72ch] whitespace-pre-wrap";

/** Whether the person is still in the panel (or nowhere): only then does a step move the focus. */
function here(panel: HTMLElement | null): boolean {
  const at = document.activeElement;
  return !at || at === document.body || Boolean(panel?.contains(at));
}

// Ask AI about the list, or about one project from its page, in two steps: see exactly what will be sent, then send
// it (ADR-0008 decision 8). Asked about one project, that project's figures alone are sent. The answer is shown as
// plain text, never as HTML. It opens as a drawer at the window's right edge, over the page rather than beside it, so
// nothing on the page moves or reflows while the person asks (the UI/UX critique of 2026-12-08). It is drawn into the
// document's body: the work area is a size container, which would otherwise hold a fixed drawer to its own height.
export function AskPanel({
  t,
  close,
  about,
  edited = false,
}: {
  t: DesktopUi;
  /** The words' language (views/worded.ts). */
  lang: Lang;
  close: () => void;
  /** The project asked about, from its page: its key and how it is named. */
  about?: { readonly key: string; readonly label: string };
  /** Budget edits made in Omnie are in the figures asked about: they are never sent, and the panel says so. */
  edited?: boolean;
}) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [providerId, setProviderId] = useState("");
  const [question, setQuestion] = useState("");
  const [preview, setPreview] = useState<AiPreview | null>(null);
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const questionField = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const answerHeading = useRef<HTMLHeadingElement>(null);
  const drawerHeading = useRef<HTMLHeadingElement>(null);
  // Each step leaves the focus where the person goes on (a pressed button turns disabled while it works, which
  // would drop the focus to the page): on what will be sent, on the answer, or back on the question after an error.
  // Only if the person is still here: an answer can take a while, and the focus isn't pulled back from elsewhere.
  useEffect(() => {
    if (preview && here(section.current)) previewHeading.current?.focus();
  }, [preview]);
  useEffect(() => {
    if (answer && here(section.current)) answerHeading.current?.focus();
  }, [answer]);
  useEffect(() => {
    if (error && here(section.current)) questionField.current?.focus();
  }, [error]);

  useEffect(() => {
    api.aiSettings().then(
      (s) => {
        setSettings(s);
        // A provider the organization has consented to, where there is one: never one a send would be refused by.
        setProviderId((current) => current || ((s.providers.find((p) => p.consented) ?? s.providers[0])?.id ?? ""));
      },
      (e: unknown) => setError(errorCode(e)),
    );
  }, []);

  const message = (code: string) => (t.ai.error as Record<string, string>)[code] ?? fill(t.app.failed, { code });
  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (e) {
      setError(errorCode(e));
    } finally {
      setBusy(false);
    }
  };

  const providers = settings?.providers ?? [];
  // Opened, the focus goes to the question, once there is one to ask; not if the person has gone on elsewhere while
  // the providers were read.
  const ready = providers.length > 0;
  useEffect(() => {
    if (settings === null) return;
    const at = document.activeElement;
    const stayed = !at || at === document.body || section.current?.contains(at) || at.getAttribute("aria-expanded") === "true";
    // With no provider to ask, the focus goes to the drawer's heading, which says so: never left on the button, which
    // the drawer covers (the review of #77).
    if (stayed) (ready ? questionField.current : drawerHeading.current)?.focus();
  }, [ready, settings]);
  // Escape closes it from anywhere on the page too, not only from inside it: it covers part of the page, so whatever
  // the focus is on there, the person can put it away without moving the focus first (WCAG 2.2, 2.4.11). Not while a
  // modal dialog (Gå til, a Bemanding dialog) is open over it, nor for an Escape something else has used.
  const closing = useRef(close);
  closing.current = close;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (section.current?.contains(e.target as Node)) return;
      if (document.querySelector("dialog[open]")) return;
      closing.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return createPortal(
    // Escape closes it, as the button does.
    <section
      ref={section}
      // At the window's right edge, its full height, 380px (at most the window less 48px): liquid glass (index.css)
      // the page shows through, blurred, its lit rim on its left, no scrim, its own scroll that never
      // scrolls the page.
      className={cn(
        "ask liquid fixed inset-y-0 right-0 z-30 w-[min(380px,calc(100vw-48px))] overflow-auto overscroll-contain border-l px-[22px] py-6 text-card-foreground",
        "[&>p]:m-0 [&>p]:mb-2",
      )}
      aria-labelledby={headingId}
      onKeyDown={(e) => {
        // Not Escape that ends an input method's composition.
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id={headingId} ref={drawerHeading} tabIndex={-1} className="m-0 font-semibold text-title tracking-[-0.005em]">
          {about ? fill(t.ai.askAbout, { project: about.label }) : t.ai.askTitle}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="icon-button text-ink-3 hover:bg-hover hover:text-ink dark:hover:bg-hover"
          onClick={close}
          aria-label={t.ai.cancel}
          title={t.ai.cancel}
        >
          <Icon name="close" size={16} />
        </Button>
      </div>
      {about ? <p className="text-ink-3">{t.ai.onlyThis}</p> : null}
      {/* Edits stay on this computer (budget_edits.rs): what is sent is the Budgetarks' own figures, which may differ. */}
      {edited ? <p className="ask-edited text-ink-3">{t.adjust.aiNote}</p> : null}
      {settings && !settings.economicToAi ? <p className="text-ink-3">{t.ai.economicWithheld}</p> : null}
      {settings && providers.length === 0 ? (
        <p className="text-ink-3">{t.ai.noProvider}</p>
      ) : (
        <form
          className="grid max-w-[720px] gap-[12px]"
          onSubmit={(e) => {
            e.preventDefault();
            // A new request starts from nothing: a failed one leaves no older preview to send.
            setAnswer(null);
            setPreview(null);
            void run(async () => setPreview(await api.aiPrepare(providerId, question, about?.key)));
          }}
        >
          {/* Fields fit the panel, however long a provider's name. */}
          <label className="grid w-full min-w-0 gap-[5px]">
            <span className={FIELD_LABEL}>{t.ai.provider}</span>
            <select
              className={SELECT}
              value={providerId}
              onChange={(e) => {
                setProviderId(e.target.value);
                setPreview(null);
              }}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {t.ai.kind[p.kind]} · {p.model} · {t.ai.location[p.location]}
                  {p.consented ? "" : ` · ${t.ai.noConsentTag}`}
                </option>
              ))}
            </select>
          </label>
          <label className="grid w-full min-w-0 gap-[5px]">
            <span className={FIELD_LABEL}>{t.ai.question}</span>
            <textarea
              className={cn(FIELD, "h-auto resize-y py-2")}
              value={question}
              maxLength={2000}
              rows={3}
              ref={questionField}
              placeholder={about ? t.ai.questionPlaceholderProject : t.ai.questionPlaceholder}
              onChange={(e) => {
                setQuestion(e.target.value);
                setPreview(null);
              }}
            />
          </label>
          <Button ref={submit} type="submit" className="justify-self-start" disabled={busy || !providerId || !question.trim()}>
            {t.ai.preview}
          </Button>
        </form>
      )}
      {preview ? (
        <div className={cn("preview", STEP)}>
          <h3 ref={previewHeading} tabIndex={-1}>
            {t.ai.previewTitle}
          </h3>
          <p>
            {t.ai.destination}: <span className={MONO}>{preview.destination}</span> · {t.ai.location[preview.location]}
          </p>
          <p className="text-ink-3">
            {t.ai.headersSent}: <span className={MONO}>{preview.headers.join(", ")}</span>
            {preview.keyHeader ? <> · {fill(t.ai.keyNotShown, { header: preview.keyHeader })}</> : null}
          </p>
          <h3>{t.ai.question}</h3>
          <p className={ANSWER}>{preview.question}</p>
          <h3>{t.ai.figuresSent}</h3>
          <pre className={PAYLOAD}>{preview.figures}</pre>
          <details className="mt-[4px] mb-[12px]">
            <summary>{t.ai.exactBytes}</summary>
            <pre className={PAYLOAD}>{preview.body}</pre>
          </details>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  // Sending uses the request up, whatever the answer: a new try starts from a new preview.
                  setPreview(null);
                  setAnswer(await api.aiSend(preview.id));
                })
              }
            >
              {t.ai.send}
            </Button>
            <QuietButton
              size="default"
              onClick={() => {
                setPreview(null);
                submit.current?.focus();
              }}
            >
              {t.ai.cancel}
            </QuietButton>
          </div>
        </div>
      ) : null}
      {answer ? (
        <div className={cn("answer", STEP)}>
          <h3 ref={answerHeading} tabIndex={-1}>
            {t.ai.answer}
          </h3>
          <p className={ANSWER}>{answer.text}</p>
          {answer.stop !== "complete" ? <p className="text-ink-3">{t.ai.stop[answer.stop]}</p> : null}
        </div>
      ) : null}
      {error ? (
        <p className="banner critical" role="alert">
          {message(error)}
        </p>
      ) : null}
    </section>,
    document.body,
  );
}

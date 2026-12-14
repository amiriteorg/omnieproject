import { type DesktopUi, fill } from "@omnie/localization";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Hook } from "../components/shell/mark.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import { errorText } from "../components.tsx";
import { Icon } from "../icons.tsx";
import { api, type Connecting, errorCode, type SetupPreview } from "../lib/ipc.ts";

// Omnie Connect's setup, for Indstillinger: the setup code that sets it up on this computer, and connecting an
// e-conomic agreement through it. Moved from Kilder, which now only shows what is connected.

// Codes worth asking again for: the way to Connect, or Connect busy for a moment. Anything else stops and
// says why, and the button works again.
const TRANSIENT: ReadonlySet<string> = new Set(["network", "timeout", "rate_limited", "source_unavailable", "internal"]);

// Connecting e-conomic from here: the link opens in the browser, and while this page is open the app asks Connect,
// two seconds after each answer, whether the person has approved. When they have, the list is read again. Only
// the newest round of asking counts, and nothing runs once the page has closed.
export function ConnectEconomic({
  t,
  disabled,
  connected,
  savedName,
  reload,
  saved,
}: {
  t: DesktopUi;
  disabled: boolean;
  /** A readable connection exists: connecting is no longer the page's main action. */
  connected: boolean;
  savedName: string | null;
  reload: () => Promise<void>;
  /** After asking Connect, done or not: the organization's name may have been saved in the settings. */
  saved?: () => void;
}) {
  const [state, setState] = useState<Connecting | null>(null);
  // The organization's name, which the page in the browser shows; remembered once it has been used.
  const [name, setName] = useState(savedName ?? "");
  useEffect(() => {
    if (savedName) setName((typed) => typed || savedName);
  }, [savedName]);
  const [error, setError] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  // From the click until Connect answers, so a second click can't start a second link. The ref also stops two
  // clicks in the same moment, before the state has changed.
  const [busy, setBusy] = useState(false);
  const starting = useRef(false);
  // Until the check made when the page opens has answered: a click then would race it.
  const [checking, setChecking] = useState(true);
  const round = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  const stop = useCallback(() => {
    round.current += 1;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  // Asks after `delay`; while it is pending, again two seconds after each answer. A failure on the way waits
  // longer each time, up to 30 seconds.
  const poll = useCallback(
    (delay = 2000, failures = 0) => {
      const mine = round.current;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        api.connectEconomicStatus().then(
          (s) => {
            if (!alive.current || mine !== round.current) return;
            setState(s);
            if (s?.status === "pending") poll(2000, 0);
            else if (s?.status === "connected") void reload();
          },
          (e: unknown) => {
            if (!alive.current || mine !== round.current) return;
            const code = errorCode(e);
            if (TRANSIENT.has(code)) {
              poll(Math.min(2000 * 2 ** (failures + 1), 30_000), failures + 1);
            } else {
              setState(null);
              setCheckError(code);
            }
          },
        );
      }, delay);
    },
    [reload],
  );
  // When the page opens, pick up a link opened before it closed: still pending, it is followed; approved, expired
  // or failed meanwhile, the card says so. When the page closes, stop asking.
  useEffect(() => {
    alive.current = true;
    const mine = round.current;
    api.connectEconomicStatus().then(
      (s) => {
        if (!alive.current || mine !== round.current) return;
        setChecking(false);
        if (!s) return;
        setState(s);
        if (s.status === "pending") poll();
        else if (s.status === "connected") void reload();
      },
      // A failure on the way is asked again, like any other check; anything else is said.
      (e: unknown) => {
        if (!alive.current || mine !== round.current) return;
        setChecking(false);
        const code = errorCode(e);
        if (TRANSIENT.has(code)) poll(4000, 1);
        else setCheckError(code);
      },
    );
    return () => {
      alive.current = false;
      stop();
    };
  }, [poll, stop, reload]);
  // A code in words: the connect card's own, then the app's, otherwise named.
  const said = (code: string): string | null => {
    const own: Readonly<Record<string, string>> = t.sources.connectErrors;
    if (Object.hasOwn(own, code)) return own[code] ?? null;
    return Object.hasOwn(t.app.errors, code) ? errorText(t, code) : null;
  };
  const nameId = useId();
  return (
    <div className="connect-economic grid gap-3">
      <div className="grid max-w-md gap-1.5">
        <Label htmlFor={nameId}>{t.sources.organizationName}</Label>
        <Input id={nameId} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} autoComplete="organization" />
        <p className="m-0 text-[12.5px] text-ink-3">{t.sources.organizationNameHint}</p>
      </div>
      <Button
        type="button"
        variant={connected ? "outline" : "default"}
        className="justify-self-start"
        disabled={disabled || busy || checking || !name.trim()}
        onClick={() => {
          if (starting.current) return;
          starting.current = true;
          // If a new link can't be made, the one already waiting is still followed.
          const waiting = state?.status === "pending";
          setError(null);
          setCheckError(null);
          setBusy(true);
          stop();
          api.connectEconomic(name.trim()).then(
            (s) => {
              starting.current = false;
              saved?.();
              if (!alive.current) return;
              setBusy(false);
              setState(s);
              poll();
            },
            (e: unknown) => {
              starting.current = false;
              saved?.();
              if (!alive.current) return;
              setBusy(false);
              setError(errorCode(e));
              if (waiting) poll();
            },
          );
        }}
      >
        {/* While a link is waiting, a new one replaces it: the person may have closed the first. */}
        <Icon name="internet" />
        {state?.status === "pending" ? t.sources.newLink : t.sources.connectEconomic}
      </Button>
      <p className="m-0 text-[12.5px] text-ink-3">{t.sources.connectHint}</p>
      {state?.status === "pending" ? (
        <p role="status" className="m-0 flex items-center gap-2 text-ink-2">
          <Hook className="size-4 motion-safe:animate-spin" />
          {t.sources.waiting}
        </p>
      ) : null}
      {state?.status === "connected" ? (
        <p className="m-0 banner ok" role="status">
          {t.sources.connectedNow}
        </p>
      ) : null}
      {state?.status === "expired" ? (
        <p className="m-0 banner warning" role="status">
          {t.sources.linkExpired}
        </p>
      ) : null}
      {state?.status === "failed" ? (
        <p className="m-0 banner warning" role="status">
          {t.sources.notUsable}
        </p>
      ) : null}
      {error === "organization-name-invalid" ? (
        <p className="m-0 banner warning" role="status">
          {t.sources.nameInvalid}
        </p>
      ) : error ? (
        <p className="m-0 banner critical" role="alert">
          {said(error) ?? fill(t.sources.connectFailed, { code: error })}
        </p>
      ) : null}
      {checkError ? (
        <p className="m-0 banner critical" role="alert">
          {fill(t.sources.checkFailed, { reason: said(checkError) ?? fill(t.app.failed, { code: checkError }) })}
        </p>
      ) : null}
    </div>
  );
}

// Setting Omnie Connect up from a setup code (setup.rs): one pasted code instead of two files placed by hand. The
// code holds a key, so the field hides it and it goes straight to Rust. It is checked first, and the person is shown
// where it points (the host and the organization) and whether it replaces the setup there, before anything is
// written. Emptied once used, or cancelled.
export function SetupCode({ t, done }: { t: DesktopUi; done: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<SetupPreview | null>(null);
  const [busy, setBusy] = useState(false);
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
  const check = () =>
    run(async () => {
      setShown(await api.connectSetupCheck(code));
    });
  const use = (replace: boolean) =>
    run(async () => {
      await api.connectSetup(code, replace);
      setCode("");
      setShown(null);
      await done();
    });
  const cancel = () => {
    setCode("");
    setShown(null);
    setError(null);
  };
  const fieldId = useId();
  return (
    <form
      className="setup-code grid max-w-xl gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void check();
      }}
    >
      <div className="grid gap-1">
        <h3 className="m-0 font-semibold text-ink text-sm">{t.sources.setupTitle}</h3>
        <p className="m-0 text-[13px] text-ink-3">{t.sources.setupIntro}</p>
      </div>
      <div className="grid max-w-md gap-1.5">
        <Label htmlFor={fieldId}>{t.sources.setupField}</Label>
        <Input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setShown(null);
          }}
        />
      </div>
      <Button type="submit" variant={shown ? "outline" : "default"} className="justify-self-start" disabled={busy || code.trim() === ""}>
        {t.sources.setupCheck}
      </Button>
      {shown ? (
        // Always a banner to stop at: it says where the company's figures will be read from.
        <div className="m-0 banner warning setup-confirm m-0" role="alert">
          <div className="grid gap-2">
            <p className="m-0">
              {fill(t.sources.setupPoints, {
                host: shown.host,
                organization: shown.organizationName ?? shown.organizationId,
              })}{" "}
              {shown.replaces ? t.sources.setupReplaces : null}
            </p>
            <p className="m-0 text-ink-2">{t.sources.setupTrust}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={busy} onClick={() => void use(shown.replaces)}>
                {shown.replaces ? t.sources.setupReplaceYes : t.sources.setupYes}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="text-ink" onClick={cancel}>
                {t.sources.setupCancel}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
      {error ? (
        <p className="m-0 banner critical" role="alert">
          {errorText(t, error)}
        </p>
      ) : null}
    </form>
  );
}

import { type DesktopUi, fill } from "@omnie/localization";
import { useEffect, useId, useRef, useState } from "react";
import { Confirm } from "../components/confirm.tsx";
import { PAYLOAD } from "../components/page.tsx";
import { Hook } from "../components/shell/mark.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs.tsx";
import { Icon } from "../icons.tsx";
import { type AiKind, type AiProvider, type AiSettings, api, capabilities, errorCode } from "../lib/ipc.ts";
import { cn } from "../lib/utils.ts";

// Indstillinger → AI: the providers, their keys (kept in the system keychain) and the organization's consent, and how
// T3 Code, Invincible, Claude Code or Codex start Omnie's MCP server.

interface Preset {
  readonly label: string;
  readonly kind: AiKind;
  readonly baseUrl: string;
  readonly model: string;
  readonly takesKey: boolean;
}

// Where each service documents its API. The model is filled in only where we know the current one.
const PRESETS: readonly Preset[] = [
  { label: "Anthropic (Claude)", kind: "anthropic", baseUrl: "https://api.anthropic.com", model: "claude-opus-5-5", takesKey: true },
  { label: "OpenAI", kind: "openai-compatible", baseUrl: "https://api.openai.com/v1", model: "", takesKey: true },
  { label: "Mistral", kind: "openai-compatible", baseUrl: "https://api.mistral.ai/v1", model: "", takesKey: true },
  { label: "OpenRouter", kind: "openai-compatible", baseUrl: "https://openrouter.ai/api/v1", model: "", takesKey: true },
  { label: "Ollama", kind: "openai-compatible", baseUrl: "http://localhost:11434/v1", model: "", takesKey: false },
  { label: "LM Studio", kind: "openai-compatible", baseUrl: "http://localhost:1234/v1", model: "", takesKey: false },
];

/** The AI settings and the one way to change them. */
/** The AI settings, and `act` to change them. `afterAct` runs after each change, done or not: a change saves the app's
 * settings, which may move settings that couldn't be read aside, and the page says where (the review of #66). */
export function useAi(afterAct?: () => void) {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    // Not in the web version: there is no AI there to ask.
    if (!capabilities.ai) return;
    api.aiSettings().then(setSettings, (e: unknown) => setError(errorCode(e)));
  }, []);
  const act = async (step: () => Promise<AiSettings | null>) => {
    try {
      setError(null);
      const next = await step();
      if (next) setSettings(next);
      return true;
    } catch (e) {
      setError(errorCode(e));
      return false;
    } finally {
      afterAct?.();
    }
  };
  return { settings, error, act };
}

/** A switch with its words beside it, the words its name. */
function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
      <Label htmlFor={id} className="font-normal text-ink leading-snug">
        {children}
      </Label>
    </div>
  );
}

function ProviderRow({
  t,
  p,
  act,
  removed,
}: {
  t: DesktopUi;
  p: AiProvider;
  act: ReturnType<typeof useAi>["act"];
  /** After this provider is removed: where the focus goes, as its row is gone. */
  removed: () => void;
}) {
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState(false);
  const keyField = useRef<HTMLInputElement>(null);
  const named = `${t.ai.kind[p.kind]} · ${p.model}`;
  return (
    <li className="provider grid gap-3 py-4">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <strong className="font-semibold text-ink">{t.ai.kind[p.kind]}</strong>
        <span className="font-mono text-[12.5px] text-ink-2">{p.model}</span>
        {/* Where it runs, as a word with its icon: on the internet is the case that needs the organization's consent. */}
        <Badge variant="outline" className={p.location === "internet" ? "border-warn/40 text-warn" : "border-input text-ink-2"}>
          <Icon name={p.location === "internet" ? "internet" : "onTrack"} size={12} />
          {t.ai.location[p.location]}
        </Badge>
        {/* Named with its provider: the visible word first (WCAG 2.5.3), and which one, as there can be several. Asked
            once more before it goes (QA, 2026-12-08). */}
        <Confirm
          trigger={
            <Button
              type="button"
              variant="link"
              size="sm"
              className="ml-auto h-auto p-0 text-ink-2 hover:text-ink"
              aria-label={`${t.ai.remove} ${named}`}
            >
              {t.ai.remove}
            </Button>
          }
          title={t.confirm.providerTitle}
          body={fill(t.confirm.providerBody, { provider: named })}
          action={t.ai.remove}
          cancel={t.confirm.cancel}
          onConfirm={() =>
            void act(() => api.aiRemoveProvider(p.id)).then((ok) => {
              if (ok) removed();
            })
          }
        />
      </div>
      <div className="font-mono text-[12.5px] text-ink-3">{p.baseUrl}</div>
      {p.takesKey ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              await api.aiSetKey(p.id, key);
              return null;
            }).then((ok) => {
              setSaved(ok);
              if (ok) setKey("");
              // The save button turns disabled with the field emptied: the focus stays in the field.
              keyField.current?.focus();
            });
          }}
        >
          <Input
            ref={keyField}
            type="password"
            autoComplete="off"
            value={key}
            placeholder={t.ai.keyPlaceholder}
            aria-label={t.ai.key}
            className="w-auto min-w-0 max-w-xs flex-1"
            onChange={(e) => {
              setKey(e.target.value);
              setSaved(false);
            }}
          />
          <Button type="submit" variant="outline" disabled={!key.trim()}>
            {t.ai.saveKey}
          </Button>
        </form>
      ) : null}
      <p className="m-0 text-[12.5px] text-ink-3 empty:hidden" role="status">
        {saved ? t.ai.keySaved : ""}
      </p>
      {p.location === "internet" ? (
        <Toggle checked={p.consented} onChange={(on) => void act(() => api.aiSetConsent({ recipient: "provider", id: p.id }, on))}>
          {t.ai.consent}
        </Toggle>
      ) : null}
      {p.location === "internet" && !p.consented ? <p className="m-0 text-[12.5px] text-ink-3">{t.ai.consentNeeded}</p> : null}
    </li>
  );
}

function AddProvider({
  t,
  act,
  saved,
  focusFirst,
  cancel,
}: {
  t: DesktopUi;
  act: ReturnType<typeof useAi>["act"];
  /** After a provider is added: the form closes, and where the focus goes. */
  saved: () => void;
  /** Opened from its button, the focus goes to its first field (the button is gone). */
  focusFirst: boolean;
  /** Closes it unsaved, by its button or Escape; absent where the form is all there is to do (no provider yet). */
  cancel?: (() => void) | undefined;
}) {
  const firstField = useRef<HTMLButtonElement>(null);
  const ids = { preset: useId(), baseUrl: useId(), model: useId() };
  useEffect(() => {
    if (focusFirst) firstField.current?.focus();
  }, [focusFirst]);
  const first = PRESETS[0] as Preset;
  const [preset, setPreset] = useState(0);
  const [baseUrl, setBaseUrl] = useState(first.baseUrl);
  const [model, setModel] = useState(first.model);
  const [kind, setKind] = useState<AiKind>(first.kind);
  const [takesKey, setTakesKey] = useState(first.takesKey);
  const choose = (i: number) => {
    const p = PRESETS[i];
    if (!p) return;
    setPreset(i);
    setKind(p.kind);
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    setTakesKey(p.takesKey);
  };
  return (
    <form
      className="add-provider grid max-w-xl gap-4 rounded-lg border border-border bg-surface-2/40 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => api.aiSaveProvider({ id: null, kind, baseUrl, model, takesKey })).then((ok) => {
          if (ok) saved();
        });
      }}
      // Escape closes it, as Cancel does; not an Escape that closes the preset's list inside it.
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !cancel || e.defaultPrevented) return;
        if (e.target instanceof Element && e.target.closest('[role="listbox"]')) return;
        e.preventDefault();
        cancel();
      }}
    >
      <h3 className="m-0 font-semibold text-ink text-sm">{t.ai.add}</h3>
      <div className="grid gap-1.5">
        <Label htmlFor={ids.preset}>{t.ai.preset}</Label>
        <Select value={String(preset)} onValueChange={(v) => choose(Number(v))}>
          <SelectTrigger id={ids.preset} ref={firstField} className="w-full max-w-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRESETS.map((p, i) => (
              <SelectItem key={p.label} value={String(i)}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={ids.baseUrl}>{t.ai.baseUrl}</Label>
        <Input id={ids.baseUrl} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} spellCheck={false} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={ids.model}>{t.ai.model}</Label>
        <Input id={ids.model} value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />
      </div>
      <Toggle checked={takesKey} onChange={setTakesKey}>
        {t.ai.takesKey}
      </Toggle>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!baseUrl.trim() || !model.trim()}>
          {t.ai.save}
        </Button>
        {cancel ? (
          <Button type="button" variant="ghost" className="text-ink-2 hover:text-ink" onClick={cancel}>
            {t.ai.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function Snippet({ t, label, text }: { t: DesktopUi; label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-2">
        <span className="text-[12.5px] text-ink-3">{label}</span>
        <Button
          type="button"
          variant="link"
          size="sm"
          className="ml-auto h-auto p-0 text-ink-2 hover:text-ink"
          // Which snippet, as there are two: the visible word first (WCAG 2.5.3).
          aria-label={`${copied ? t.agents.copied : t.agents.copy} ${label}`}
          onClick={() => {
            navigator.clipboard.writeText(text).then(
              () => setCopied(true),
              () => setCopied(false),
            );
          }}
        >
          {copied ? <Icon name="check" /> : null}
          {copied ? t.agents.copied : t.agents.copy}
        </Button>
      </div>
      <pre className={cn(PAYLOAD, "m-0")}>{text}</pre>
    </div>
  );
}

/** What may leave, in one line: how many providers, how many with consent, and whether agents get anything. */
export function AiStatus({ t, settings }: { t: DesktopUi; settings: AiSettings }) {
  return (
    <p className="advanced-status m-0 text-[13px] text-ink-2">
      {settings.providers.length === 0
        ? t.sources.statusNoProvider
        : fill(t.sources.statusProviders, {
            count: settings.providers.length,
            consented: settings.providers.filter((p) => p.consented).length,
          })}{" "}
      {settings.mcpConsented ? t.sources.statusAgentsOn : t.sources.statusAgentsOff}
    </p>
  );
}

/** The providers, then the agents: Indstillinger's AI section, under its heading. */
export function AiSettingsBody({ t, ai }: { t: DesktopUi; ai: ReturnType<typeof useAi> }) {
  const providersHeading = useRef<HTMLHeadingElement>(null);
  const [adding, setAdding] = useState(false);
  // Closed unsaved, the focus goes back to the button that opened it, there again.
  const addButton = useRef<HTMLButtonElement>(null);
  const [backToAdd, setBackToAdd] = useState(false);
  useEffect(() => {
    if (backToAdd && !adding) {
      addButton.current?.focus();
      setBackToAdd(false);
    }
  }, [backToAdd, adding]);
  const [setup, setSetup] = useState(false);
  const message = (code: string) => (t.ai.error as Record<string, string>)[code] ?? fill(t.app.failed, { code });
  const s = ai.settings;
  const command = s?.mcp.command ?? "";
  const args = s?.mcp.args ?? ["--mcp"];
  const json = JSON.stringify({ mcpServers: { "omnie-project": { command, args } } }, null, 2);
  const toml = `[mcp_servers.omnie-project]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}`;
  return (
    <div className="grid gap-5">
      {s ? <AiStatus t={t} settings={s} /> : null}
      {s && !s.economicToAi ? (
        // Always there while e-conomic's figures go to no model: a notice, not news, so not announced again on
        // every visit.
        <p className="banner warning m-0">{t.ai.economicWithheld}</p>
      ) : null}
      <div>
        <h3 ref={providersHeading} tabIndex={-1} className="m-0 font-semibold text-ink text-sm outline-none">
          {t.ai.providers}
        </h3>
        {s && s.providers.length === 0 ? (
          <p className="mt-3 mb-0 flex items-center gap-2 text-ink-3">
            <Hook className="size-4" />
            {t.ai.none}
          </p>
        ) : null}
        <ul className="m-0 list-none divide-y divide-border p-0">
          {s?.providers.map((p) => (
            <ProviderRow key={p.id} t={t} p={p} act={ai.act} removed={() => providersHeading.current?.focus()} />
          ))}
        </ul>
      </div>
      {/* The form for a new provider waits behind its button, unless there is none yet. */}
      {adding || (s !== null && s.providers.length === 0) ? (
        <AddProvider
          t={t}
          act={ai.act}
          focusFirst={adding}
          cancel={
            s !== null && s.providers.length > 0
              ? () => {
                  setAdding(false);
                  setBackToAdd(true);
                }
              : undefined
          }
          saved={() => {
            // Closed and emptied, so the same provider isn't added twice; the focus on the list it joined.
            setAdding(false);
            providersHeading.current?.focus();
          }}
        />
      ) : (
        <Button ref={addButton} type="button" variant="outline" className="justify-self-start" onClick={() => setAdding(true)}>
          {t.ai.addOpen}
        </Button>
      )}
      {ai.error ? (
        <p className="banner critical m-0" role="alert">
          {message(ai.error)}
        </p>
      ) : null}
      <Separator />
      <div className="grid gap-3">
        <h3 className="m-0 font-semibold text-ink text-sm">{t.agents.title}</h3>
        <p className="m-0 text-[13px] text-ink-3">{t.agents.intro}</p>
        <p className="m-0 text-[13px] text-ink-3">{t.agents.rules}</p>
        <Toggle checked={s?.mcpConsented ?? false} onChange={(on) => void ai.act(() => api.aiSetConsent({ recipient: "mcp" }, on))}>
          {t.agents.consent}
        </Toggle>
        {s && !s.mcpConsented ? <p className="m-0 text-[12.5px] text-ink-3">{t.agents.off}</p> : null}
        {/* The setup is for whoever adds Omnie to an agent: there when asked for. Drawn as the page's other disclosures
            are (14px, 500, Ink 2, a 16px masked chevron 6px before it, no button padding), so the three read as one kind. */}
        <Button
          type="button"
          variant="link"
          className="h-auto justify-self-start gap-1.5 p-0 font-medium text-[14px] text-ink-2 hover:text-ink hover:no-underline"
          aria-expanded={setup}
          onClick={() => setSetup(!setup)}
        >
          <span className={cn("chevron-mask size-[16px] shrink-0", !setup && "-rotate-90")} aria-hidden="true" />
          {t.agents.setupToggle}
        </Button>
        {setup ? (
          <div className="grid gap-3">
            <p className="m-0 text-ink-2">{t.agents.setup}</p>
            <Tabs defaultValue="json">
              <TabsList aria-label={t.agents.formats}>
                <TabsTrigger value="json">{t.agents.jsonTab}</TabsTrigger>
                <TabsTrigger value="toml">{t.agents.tomlTab}</TabsTrigger>
              </TabsList>
              <TabsContent value="json">
                <Snippet t={t} label={t.agents.jsonFor} text={json} />
              </TabsContent>
              <TabsContent value="toml">
                <Snippet t={t} label={t.agents.tomlFor} text={toml} />
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
      </div>
    </div>
  );
}

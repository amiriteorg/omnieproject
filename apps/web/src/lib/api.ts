import {
  AnalysisJson,
  ApiErrorJson,
  ChangeOrderListJson,
  CloseJson,
  EntriesJson,
  ImportCommitJson,
  ImportPreviewJson,
  ImportsJson,
  IntegrationsJson,
  LiveJson,
  LiveLinkResultJson,
  PortfolioJson,
  ProjectLiveJson,
  ProjectWorkspaceJson,
  WorkspaceInfoJson,
} from "@omnie/contracts";
import type { Lang } from "@omnie/localization";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";

// The API client. Every response is checked against the contract before the app uses it: a response
// that doesn't fit is an error, never a guess. The API is same-origin under /api (plan §5.2).

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

let currentLang: Lang = "da";
export function setApiLang(lang: Lang): void {
  currentLang = lang;
}

type Init = { method: "POST" | "PUT"; body: unknown } | { method: "POST"; file: Blob; type: string };

async function request<S extends z.ZodType>(path: string, schema: S, init?: Init): Promise<z.infer<S>> {
  const res = await fetch(`/api/v1${path}`, {
    method: init?.method ?? "GET",
    headers: {
      Accept: "application/json",
      "Accept-Language": currentLang,
      ...(init ? { "Content-Type": "file" in init ? init.type : "application/json" } : {}),
    },
    ...(init ? { body: "file" in init ? init.file : JSON.stringify(init.body) } : {}),
    credentials: "same-origin",
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const e = ApiErrorJson.safeParse(body);
    // The server's message is already in the request's language; without one the page shows its own text.
    throw new ApiError(res.status, e.success ? e.data.error.code : "invalid_response", e.success ? e.data.error.message : "");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(res.status, "invalid_response", "");
  return parsed.data;
}

const q = (period: string | undefined) => (period ? `?period=${encodeURIComponent(period)}` : "");

export const useInfo = () =>
  useQuery({ queryKey: ["workspace"], queryFn: () => request("/workspace", WorkspaceInfoJson), staleTime: 60_000 });
export const usePortfolio = (period: string | undefined) =>
  useQuery({ queryKey: ["portfolio", period], queryFn: () => request(`/portfolio${q(period)}`, PortfolioJson), enabled: Boolean(period) });
export const useWorkspace = (id: string, period: string | undefined) =>
  useQuery({
    queryKey: ["project", id, period],
    queryFn: () => request(`/projects/${encodeURIComponent(id)}/workspace${q(period)}`, ProjectWorkspaceJson),
    enabled: Boolean(period),
  });
export const useEntries = (id: string, period: string | undefined, category: string | undefined) =>
  useQuery({
    queryKey: ["entries", id, period, category],
    queryFn: () =>
      request(
        `/projects/${encodeURIComponent(id)}/entries${q(period)}${category ? `${period ? "&" : "?"}category=${encodeURIComponent(category)}` : ""}`,
        EntriesJson,
      ),
    enabled: Boolean(period),
  });
export const useChangeOrders = () =>
  useQuery({ queryKey: ["change-orders"], queryFn: () => request("/change-orders", ChangeOrderListJson) });
export const useClose = (period: string | undefined) =>
  useQuery({ queryKey: ["close", period], queryFn: () => request(`/close${q(period)}`, CloseJson), enabled: Boolean(period) });
export const useAnalysis = () => useQuery({ queryKey: ["analysis"], queryFn: () => request("/analysis", AnalysisJson) });
export const useIntegrations = () => useQuery({ queryKey: ["integrations"], queryFn: () => request("/integrations", IntegrationsJson) });
// Live e-conomic through Omnie Connect: read when a page asks, and again at most once a minute while it stays open.
// `enabled` false: not read at all (a page that doesn't need it this time).
export const useLive = (enabled = true) =>
  useQuery({ queryKey: ["live"], queryFn: () => request("/live", LiveJson), staleTime: 60_000, enabled });
export const useProjectLive = (id: string) =>
  useQuery({
    queryKey: ["live", id],
    queryFn: () => request(`/projects/${encodeURIComponent(id)}/live`, ProjectLiveJson),
    staleTime: 60_000,
  });

export const useImports = () => useQuery({ queryKey: ["imports"], queryFn: () => request("/imports", ImportsJson) });

// A preview's current status: another import may have changed it since it was made. Not retried: an expired
// preview stays expired.
export const importPreviewQuery = (initial: ImportPreviewJson) => ({
  queryKey: ["import", initial.id],
  queryFn: () => request(`/imports/${encodeURIComponent(initial.id)}`, ImportPreviewJson),
  initialData: initial,
  retry: false,
});
export const useImportPreview = (initial: ImportPreviewJson) => useQuery(importPreviewQuery(initial));
export const useImportPreviews = (initial: readonly ImportPreviewJson[]) =>
  useQueries({ queries: initial.map((p) => importPreviewQuery(p)) });

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const IMPORT_EXAMPLE_URL = "/api/v1/import-example";

// Uploads a workbook for a preview; nothing changes until the preview is committed.
export const uploadImport = (file: File) =>
  request(`/imports?name=${encodeURIComponent(file.name)}`, ImportPreviewJson, { method: "POST", file, type: XLSX_TYPE });

// Writes answer with a small acknowledgement; the pages reload their figures afterwards.
const Ok = z.unknown();

// Every write reloads everything, also when it fails: figures depend on each other across pages, and a
// refused write (someone changed it meanwhile) must show the current version to try again from.
function useWrite<A>(fn: (args: A) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => client.invalidateQueries() });
}

export const useMoveChangeOrder = () =>
  useWrite((a: { projectId: string; id: string; to: string; expectedVersion: number; rationale: string | null; period: string }) =>
    request(`/projects/${encodeURIComponent(a.projectId)}/change-orders/${encodeURIComponent(a.id)}/transition`, Ok, {
      method: "POST",
      body: { to: a.to, expectedVersion: a.expectedVersion, rationale: a.rationale, period: a.period },
    }),
  );

export const useDecideAssumption = () =>
  useWrite(
    (a: { projectId: string; id: string; to: "approved" | "rejected"; expectedVersion: number; rationale: string; period: string }) =>
      request(`/projects/${encodeURIComponent(a.projectId)}/assumptions/${encodeURIComponent(a.id)}/decide`, Ok, {
        method: "POST",
        body: { to: a.to, expectedVersion: a.expectedVersion, rationale: a.rationale, period: a.period },
      }),
  );

export const useSaveForecast = () =>
  useWrite(
    (a: {
      projectId: string;
      period: string;
      lines: { categoryId: string; incurredUnbooked: string; openCommitments: string; uncommittedRemaining: string }[];
      note: string;
      approve: boolean;
      rationale: string | null;
      basedOn: number | null;
    }) =>
      request(`/projects/${encodeURIComponent(a.projectId)}/forecasts`, Ok, {
        method: "POST",
        body: { period: a.period, lines: a.lines, note: a.note, approve: a.approve, rationale: a.rationale, basedOn: a.basedOn },
      }),
  );

export const useSignOff = () =>
  useWrite((a: { period: string; projectId: string; role: "pm" | "finance" }) =>
    request(`/close/${a.period}/sign-off`, Ok, { method: "POST", body: { projectId: a.projectId, role: a.role } }),
  );

export const useApproveClose = () =>
  useWrite((a: { period: string; rationale: string }) =>
    request(`/close/${a.period}/approve`, Ok, { method: "POST", body: { rationale: a.rationale } }),
  );

export const useCommitImport = () =>
  useWrite((a: { id: string; expected: "new" | "replace" }) =>
    request(`/imports/${encodeURIComponent(a.id)}/commit`, ImportCommitJson, { method: "POST", body: { expected: a.expected } }),
  );
export const useDiscardImport = () =>
  useWrite((id: string) => request(`/imports/${encodeURIComponent(id)}/discard`, Ok, { method: "POST", body: {} }));

type SourceRef = { connectionId: string; sourceProjectId: string };
// Pairs an e-conomic project with a workbook project in one step on the server, moving it from the project
// the page shows holding it (`replaces`; refused if another holds it by now); with `to` null, removes the
// pairing of the project that has it.
export const useLiveLink = () =>
  useWrite((a: { link: SourceRef; from: string | null; fromNumber: string | null; to: string | null }) =>
    a.to
      ? request(`/projects/${encodeURIComponent(a.to)}/live-link`, LiveLinkResultJson, {
          method: "PUT",
          body: { link: a.link, replaces: a.fromNumber },
        })
      : a.from
        ? request(`/projects/${encodeURIComponent(a.from)}/live-link`, LiveLinkResultJson, { method: "PUT", body: { link: null } })
        : Promise.resolve(null),
  );
// Removes a pairing by project number, also for a workbook project that isn't loaded.
export const useLiveUnlink = () =>
  useWrite((projectNumber: string) =>
    request(`/live-links/${encodeURIComponent(projectNumber)}`, LiveLinkResultJson, { method: "PUT", body: { link: null } }),
  );

export const useDemoSource = () => useWrite((online: boolean) => request("/demo/source", Ok, { method: "POST", body: { online } }));
export const useDemoReset = () => useWrite(() => request("/demo/reset", Ok, { method: "POST", body: {} }));

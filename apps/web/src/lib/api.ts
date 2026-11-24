import type { Problem } from "@opsx/contracts";

// One small client for the OpsX API: same origin, cookie session, CSRF header on writes, customer scope header,
// RFC 9457 problems turned into ApiError.

export class ApiError extends Error {
  constructor(public readonly problem: Problem) {
    super(problem.detail ?? problem.title);
  }
  get status() {
    return this.problem.status;
  }
}

let scope = "all";
export function setScopeHeader(s: string) {
  scope = s;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(method !== "GET" ? { "X-OpsX-Request": "1" } : {}),
        "X-OpsX-Scope": scope,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError({
      status: 0,
      title: "OpsX is unreachable",
      kind: "unavailable",
      detail: "The OpsX server didn't answer. Check that it is running and your tunnel or network is up.",
    });
  }
  const text = await res.text();
  const data: unknown = text ? safeJson(text) : null;
  if (!res.ok) {
    const p = (data && typeof data === "object" ? data : {}) as Partial<Problem>;
    throw new ApiError({
      status: res.status,
      title: p.title ?? `Request failed (${res.status})`,
      kind: p.kind ?? "internal",
      detail: p.detail,
      stage: p.stage,
      issues: p.issues,
    });
  }
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

/** Field messages from a 400 problem, keyed by field path. */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError) || !e.problem.issues) return {};
  return Object.fromEntries(e.problem.issues.map((i) => [i.path, i.message]));
}

export function messageOf(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Something went wrong.";
}

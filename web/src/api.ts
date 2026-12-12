// The API client: one fetch wrapper with the CSRF header, errors as sentences, and the signed-in user's type.
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: unknown,
  ) {
    super(message);
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-OpsX-Request": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = res.headers.get("content-type")?.includes("json")
    ? await res.json()
    : null;
  const message = res.ok
    ? undefined
    : typeof data?.message === "string"
      ? data.message
      : (data?.message?.message ?? `Request failed (${res.status})`);
  // Every change the API records names its record (server/src/change-recorder.ts); the shell offers to send it to a
  // manager (app/send-to-manager.tsx). Successful and failed changes alike.
  const change = res.headers.get("X-OpsX-Change");
  if (change && method !== "GET")
    window.dispatchEvent(new CustomEvent<ChangeEvent>("opsx:change", { detail: { id: change, ok: res.ok, method, path, message } }));
  if (!res.ok) throw new ApiError(res.status, message!, data);
  return data as T;
}

export interface ChangeEvent {
  id: string;
  ok: boolean;
  method: string;
  path: string;
  message?: string;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export type Role = "viewer" | "engineer" | "soc_lead" | "admin";
export type Stage = "change_password" | "full";
export interface Me {
  user: {
    id: string;
    username: string;
    email: string | null;
    name: string;
    role: Role;
  };
  stage: Stage;
  /** Limited to some customers; pages that can't keep customers apart yet are refused. */
  limited?: boolean;
}

export const ROLE_LABEL: Record<Role, string> = {
  viewer: "Viewer",
  engineer: "Engineer",
  soc_lead: "SOC Lead",
  admin: "Admin",
};

export function when(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return d.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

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
  if (!res.ok) {
    const message =
      typeof data?.message === "string"
        ? data.message
        : (data?.message?.message ?? `Request failed (${res.status})`);
    throw new ApiError(res.status, message, data);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

export type Role = "viewer" | "engineer" | "soc_lead" | "admin";
export type Stage = "mfa" | "change_password" | "enroll" | "full";
export interface Me {
  user: {
    id: string;
    email: string;
    name: string;
    role: Role;
    mfaEnabled: boolean;
  };
  stage: Stage;
  /** TEMPORARY: the server let this request in without sign-in (OPSX_DEV_AUTO_LOGIN). */
  devAutoLogin?: boolean;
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

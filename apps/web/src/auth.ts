export type AuthUser = { id: string; name: string; email: string };

// Same host as FRONTEND_URL so the session cookie counts as first-party and is
// sent on these requests. Reaching the API through 127.0.0.1 while the app runs
// on localhost would drop the cookie.
export const API_ORIGIN = "http://localhost:3001";
const API = `${API_ORIGIN}/api`;

let onUnauthorized: (() => void) | null = null;

/** Called when the API rejects a request because the session is gone. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

export async function request<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API}${endpoint}`, {
    credentials: "include",
    ...options,
    headers: { ...(options?.body ? { "Content-Type": "application/json" } : {}), ...(options?.headers as Record<string, string> | undefined) }
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && !endpoint.startsWith("/auth/")) onUnauthorized?.();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}

export function currentSession() {
  return request<{ user: AuthUser }>("/auth/session");
}

export function login(email: string, password: string) {
  return request<{ user: AuthUser }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
}

export function register(name: string, email: string, password: string) {
  return request<{ user: AuthUser }>("/auth/register", { method: "POST", body: JSON.stringify({ name, email, password }) });
}

export function logout() {
  return request<{ ok: boolean }>("/auth/logout", { method: "POST" });
}

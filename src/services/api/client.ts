const DEFAULT_API_BASE_URL = import.meta.env.PROD
  ? "/api/v1"
  : "http://localhost:8000/api/v1";
const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL
).replace(/\/$/, "");
const SESSION_NAMESPACE = /^\/offer-app(?:\/|\.html$|$)/.test(window.location.pathname) ? "senzoft-offers" : "senzoft-admin";
const ACCESS_KEY = `${SESSION_NAMESPACE}-access`;
const REFRESH_KEY = `${SESSION_NAMESPACE}-refresh`;

export type ApiError = {
  success?: false;
  error?: { code?: string; message?: string; details?: unknown };
  detail?: string;
  non_field_errors?: string[];
};

export const tokenStore = {
  access: () => sessionStorage.getItem(ACCESS_KEY),
  refresh: () => sessionStorage.getItem(REFRESH_KEY),
  set: (access: string, refresh?: string) => {
    sessionStorage.setItem(ACCESS_KEY, access);
    if (refresh) sessionStorage.setItem(REFRESH_KEY, refresh);
  },
  clear: () => {
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
  },
};

export const SESSION_EXPIRED_EVENT = "senzoft-session-expired";

let refreshInFlight: { token: string; result: Promise<string | null> } | null = null;

function expireSession() {
  tokenStore.clear();
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}

function refreshAccessToken() {
  const refresh = tokenStore.refresh();
  if (!refresh) return Promise.resolve(null);
  if (refreshInFlight?.token === refresh) return refreshInFlight.result;

  const result = (async () => {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/auth/refresh/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ refresh }),
      });
    } catch {
      throw new Error("Your session could not be refreshed. Please try again.");
    }

    if (tokenStore.refresh() !== refresh) return tokenStore.access();
    if ([400, 401, 403].includes(response.status)) return null;
    if (!response.ok) throw new Error("Your session could not be refreshed. Please try again.");

    const payload = (await response.json()) as { access?: string; refresh?: string };
    if (tokenStore.refresh() !== refresh) return tokenStore.access();
    if (!payload.access) throw new Error("Your session could not be refreshed. Please try again.");
    tokenStore.set(payload.access, payload.refresh);
    return payload.access;
  })().finally(() => {
    if (refreshInFlight?.result === result) refreshInFlight = null;
  });

  refreshInFlight = { token: refresh, result };
  return result;
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  token?: string | null,
  canRetry = true,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  const managesSession = token === undefined || (token !== null && token === tokenStore.access());
  let access = token === undefined ? tokenStore.access() : token;
  const storedRefresh = tokenStore.refresh();
  if (token === undefined && !access && storedRefresh) {
    access = await refreshAccessToken();
    if (!access) {
      if (tokenStore.refresh() === storedRefresh) expireSession();
      throw new Error("Your session expired. Please sign in again.");
    }
  }

  const send = (accessToken: string | null) => {
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    return fetch(`${API_BASE_URL}/${path.replace(/^\//, "")}`, { ...init, headers }).catch((reason: unknown) => {
      throw new Error(
        reason instanceof Error && reason.message !== "Failed to fetch"
          ? reason.message
          : "The sign-in service could not be reached. Please try again.",
      );
    });
  };

  let response: Response;
  let retriedTransport = false;
  try {
    response = await send(access);
  } catch (reason) {
    if (!canRetry) throw reason;
    retriedTransport = true;
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    response = await send(access);
  }
  if ([502, 504].includes(response.status) && canRetry && !retriedTransport) {
    await new Promise((resolve) => window.setTimeout(resolve, 1200));
    response = await send(access);
  }
  if (response.status === 401 && managesSession) {
    const latest = tokenStore.access();
    if (canRetry && (access || tokenStore.refresh()) && (latest || tokenStore.refresh())) {
      const refreshed = latest && latest !== access ? latest : await refreshAccessToken();
      if (refreshed) {
        access = refreshed;
        response = await send(refreshed);
      }
    }
    if (response.status === 401 && tokenStore.access() === access) {
      expireSession();
      throw new Error("Your session expired. Please sign in again.");
    }
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload as ApiError | null;
    const message =
      error?.error?.message ?? error?.detail ?? error?.non_field_errors?.[0];
    throw new Error(
      message ??
        (response.status >= 500
          ? "The service is temporarily unavailable. Please try again shortly."
          : `The request failed (${response.status}).`),
    );
  }
  return payload as T;
}

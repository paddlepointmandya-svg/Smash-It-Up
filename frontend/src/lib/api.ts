import { useSyncExternalStore } from "react";
import type { Audience, OtpRequestOut, Principal, TokenOut } from "./types";

export const API_BASE = "/api/v1";
export const FACILITY_SLUG: string = import.meta.env.VITE_FACILITY_SLUG ?? "smash-it-up";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// --- session store (access tokens live in memory only; refresh tokens are httpOnly cookies) ------------
export interface Session {
  token: string;
  principal: Principal;
}

const sessions: Record<Audience, Session | null> = { staff: null, customer: null };
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getSession(audience: Audience): Session | null {
  return sessions[audience];
}

export function setSession(audience: Audience, session: Session | null): void {
  sessions[audience] = session;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(audience: Audience): Session | null {
  return useSyncExternalStore(
    subscribe,
    () => sessions[audience],
    () => sessions[audience],
  );
}

export function can(session: Session | null, permission: string): boolean {
  return !!session && session.principal.permissions.includes(permission);
}

// --- error parsing -----------------------------------------------------------------------------------
export async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string; details?: Record<string, unknown> } };
    if (body.error?.code) {
      return new ApiError(res.status, body.error.code, body.error.message ?? "Request failed", body.error.details ?? {});
    }
  } catch {
    /* non-JSON error body */
  }
  return new ApiError(res.status, `http_${res.status}`, res.statusText || "Request failed");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- refresh (single-flight per audience) ------------------------------------------------------------
const inflight: Partial<Record<Audience, Promise<boolean>>> = {};

export function refresh(audience: Audience): Promise<boolean> {
  const existing = inflight[audience];
  if (existing) return existing;
  const run = (async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let res: Response;
      try {
        res = await fetch(`${API_BASE}/auth/refresh?audience=${audience}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-Requested-With": "courtos", Accept: "application/json" },
        });
      } catch {
        return false;
      }
      if (res.ok) {
        const body = (await res.json()) as TokenOut;
        setSession(audience, { token: body.access_token, principal: body.principal });
        return true;
      }
      const err = await parseError(res);
      if (err.code === "refresh_race" && attempt === 0) {
        await sleep(300);
        continue;
      }
      setSession(audience, null);
      return false;
    }
    return false;
  })().finally(() => {
    delete inflight[audience];
  });
  inflight[audience] = run;
  return run;
}

// --- request -----------------------------------------------------------------------------------------
export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  audience?: Audience;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** Signed booking-link key: sent as a header so it never lands in URLs, logs or referrers. */
  bookingKey?: string;
}

const RETRYABLE_AUTH = new Set(["token_expired", "token_invalid", "unauthorized"]);

async function send(path: string, opts: RequestOptions): Promise<Response> {
  // X-Requested-With is the API's CSRF marker; sending it everywhere is harmless and keeps staff writes valid.
  const headers: Record<string, string> = { Accept: "application/json", "X-Requested-With": "courtos" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const session = opts.audience ? sessions[opts.audience] : null;
  if (session) headers.Authorization = `Bearer ${session.token}`;
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  if (opts.bookingKey) headers["X-Booking-Key"] = opts.bookingKey;
  try {
    return await fetch(`${API_BASE}${path}`, {
      method: opts.method ?? "GET",
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
      signal: opts.signal,
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    throw new ApiError(0, "network_error", "Can't reach the server. Check your connection and try again.");
  }
}

/** Fetch with auth + one transparent refresh/retry on an expired or missing access token. */
export async function request(path: string, opts: RequestOptions = {}): Promise<Response> {
  let res = await send(path, opts);
  if (res.status === 401 && opts.audience) {
    const err = await parseError(res.clone());
    if (RETRYABLE_AUTH.has(err.code) && (await refresh(opts.audience))) {
      res = await send(path, opts);
    } else if (err.code === "session_invalid") {
      setSession(opts.audience, null);
    }
  }
  if (!res.ok) throw await parseError(res);
  return res;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await request(path, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function apiBlobUrl(path: string, audience?: Audience, bookingKey?: string): Promise<string> {
  const res = await request(path, { audience, bookingKey });
  return URL.createObjectURL(await res.blob());
}

// --- auth actions ------------------------------------------------------------------------------------
export async function loginStaff(email: string, password: string): Promise<Principal> {
  const body = await api<TokenOut>("/auth/staff/login", { method: "POST", body: { email, password } });
  setSession("staff", { token: body.access_token, principal: body.principal });
  return body.principal;
}

export function requestOtp(phone: string): Promise<OtpRequestOut> {
  return api<OtpRequestOut>("/auth/otp/request", { method: "POST", body: { phone } });
}

export async function verifyOtp(challengeId: string, code: string, fullName?: string): Promise<Principal> {
  const body = await api<TokenOut>("/auth/otp/verify", {
    method: "POST",
    body: { challenge_id: challengeId, code, full_name: fullName || null },
  });
  setSession("customer", { token: body.access_token, principal: body.principal });
  return body.principal;
}

export async function logout(audience: Audience): Promise<void> {
  try {
    await fetch(`${API_BASE}/auth/logout?audience=${audience}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-Requested-With": "courtos" },
    });
  } finally {
    setSession(audience, null);
    for (const listener of logoutListeners) listener(audience);
  }
}

type LogoutListener = (audience: Audience) => void;
const logoutListeners = new Set<LogoutListener>();
/** Runs after any sign-out (all call sites), e.g. to drop cached data on shared devices. */
export function onLogout(listener: LogoutListener): () => void {
  logoutListeners.add(listener);
  return () => logoutListeners.delete(listener);
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

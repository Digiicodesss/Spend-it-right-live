export const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

const DEFAULT_TIMEOUT_MS = 15_000;
const RETRY_TIMEOUT_MS = 30_000;
const ASK_TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [450, 1200];
const RETRYABLE_STATUSES = new Set([502, 503, 504]);

const SWR_PREFIX = "sir-swr-v1:";
const SWR_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours; always revalidated quietly in background
const memoryCache = new Map();

export class ApiError extends Error {
  constructor(message, status, code = null, payload = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function readSwr(key) {
  const mem = memoryCache.get(key);
  if (mem && Date.now() - mem.ts < SWR_TTL_MS) {
    return mem.data;
  }
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(`${SWR_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.ts !== "number" || Date.now() - parsed.ts > SWR_TTL_MS) {
      return null;
    }
    memoryCache.set(key, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

function writeSwr(key, data) {
  if (data === null || data === undefined) return;
  const entry = { ts: Date.now(), data };
  memoryCache.set(key, entry);
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(`${SWR_PREFIX}${key}`, JSON.stringify(entry));
  } catch {
    // Ignore SecurityError / QuotaExceededError in private browsing or WebViews
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchOnce(url, options, timeoutMs) {
  const externalSignal = options.signal || null;
  const timeoutController = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => timeoutController.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw externalSignal.reason || new DOMException("Aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);

  let res;
  try {
    const fetchOpts = { ...options };
    delete fetchOpts.signal;
    res = await fetch(url, {
      cache: "no-store",
      ...fetchOpts,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      signal: timeoutController.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new ApiError("Request timed out while waiting for the server.", 504, "TIMEOUT");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const code = data?.error || null;
    const message =
      data?.message ||
      (typeof data?.detail === "string" ? data.detail : null) ||
      `Request failed with HTTP ${res.status}`;
    throw new ApiError(message, res.status, code, data);
  }
  return data;
}

async function request(path, options = {}) {
  const {
    retries = 0,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retryTimeoutMs = RETRY_TIMEOUT_MS,
    ...fetchOptions
  } = options;
  const url = `${API_BASE}${path}`;
  const maxAttempts = 1 + Math.max(0, retries);

  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const currentTimeout = attempt === 0 ? timeoutMs : retryTimeoutMs;
    try {
      return await fetchOnce(url, fetchOptions, currentTimeout);
    } catch (err) {
      lastErr = err;
      // Never retry caller-initiated aborts.
      if (fetchOptions.signal?.aborted || (err?.name === "AbortError" && !err?.status)) {
        throw err;
      }
      const isTransientStatus = err instanceof ApiError && RETRYABLE_STATUSES.has(err.status);
      const isNetworkOrTimeout =
        err instanceof TypeError ||
        (err instanceof ApiError && err.code === "TIMEOUT");
      const canRetry = attempt < maxAttempts - 1 && (isTransientStatus || isNetworkOrTimeout);
      if (!canRetry) throw err;

      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      await sleep(delay, fetchOptions.signal);
    }
  }
  throw lastErr;
}

export function getCachedPresets() {
  return readSwr("presets");
}

export function getCachedBacktest() {
  return readSwr("backtest");
}

export function getCachedCreators() {
  return readSwr("creators_360");
}

export function fetchHealth() {
  return request("/api/health", {
    method: "GET",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retryTimeoutMs: RETRY_TIMEOUT_MS,
    retries: 2,
  });
}

export async function fetchPresets() {
  const data = await request("/api/presets", {
    method: "GET",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retryTimeoutMs: RETRY_TIMEOUT_MS,
    retries: 2,
  });
  writeSwr("presets", data);
  return data;
}

export async function fetchBacktest() {
  const data = await request("/api/backtest", {
    method: "GET",
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retryTimeoutMs: RETRY_TIMEOUT_MS,
    retries: 2,
  });
  writeSwr("backtest", data);
  return data;
}

export async function fetchCreators(
  { niche = "", tier = "", search = "", limit = 360 } = {},
  { signal } = {}
) {
  const params = new URLSearchParams();
  if (niche) params.set("niche", niche);
  if (tier) params.set("tier", tier);
  if (search) params.set("search", search);
  params.set("limit", String(limit));
  const data = await request(`/api/creators?${params.toString()}`, {
    method: "GET",
    signal,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retryTimeoutMs: RETRY_TIMEOUT_MS,
    retries: 2,
  });
  if (!niche && !tier && !search && Number(limit) === 360 && Array.isArray(data)) {
    writeSwr("creators_360", data);
  }
  return data;
}

export function generatePlan(payload, { signal } = {}) {
  return request("/api/plan", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retryTimeoutMs: RETRY_TIMEOUT_MS,
    retries: 1,
  });
}

export function approvePlan(payload) {
  // Non-idempotent write action: do NOT auto-retry blindly.
  return request("/api/approve", {
    method: "POST",
    body: JSON.stringify(payload),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    retries: 0,
  });
}

export function askAssistant(payload, { signal } = {}) {
  // LLM request: generous timeout, no blind duplicate retry.
  return request("/api/ask", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
    timeoutMs: ASK_TIMEOUT_MS,
    retries: 0,
  });
}

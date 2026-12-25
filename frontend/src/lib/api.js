export const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message, status, code = null, payload = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

async function request(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const hasExternalSignal = Boolean(options.signal);
  const timeoutController = hasExternalSignal ? null : new AbortController();
  const timer = timeoutController
    ? setTimeout(() => timeoutController.abort(), 60_000)
    : null;

  let res;
  try {
    res = await fetch(url, {
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
      ...options,
      signal: options.signal || timeoutController?.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError" && timeoutController?.signal.aborted) {
      throw new ApiError("Request timed out while waiting for the server.", 504, "TIMEOUT");
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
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

export function fetchHealth() {
  return request("/api/health", { method: "GET" });
}

export function fetchPresets() {
  return request("/api/presets", { method: "GET" });
}

export function fetchBacktest() {
  return request("/api/backtest", { method: "GET" });
}

export function fetchCreators({ niche = "", tier = "", search = "", limit = 360 } = {}, { signal } = {}) {
  const params = new URLSearchParams();
  if (niche) params.set("niche", niche);
  if (tier) params.set("tier", tier);
  if (search) params.set("search", search);
  params.set("limit", String(limit));
  return request(`/api/creators?${params.toString()}`, { method: "GET", signal });
}

export function generatePlan(payload, { signal } = {}) {
  return request("/api/plan", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export function approvePlan(payload) {
  return request("/api/approve", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function askAssistant(payload, { signal } = {}) {
  return request("/api/ask", {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export async function financeApi(path: string, options: RequestInit & { timeoutMs?: number } = {}) {
  const { timeoutMs = 8_000, signal, ...requestOptions } = options;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort();
  signal?.addEventListener("abort", abortFromCaller, { once: true });
  try {
    const response = await fetch(`${apiBaseUrl}${path}`, {
      ...requestOptions,
      credentials: "include",
      signal: controller.signal,
      headers: {
        ...(requestOptions.body ? { "Content-Type": "application/json" } : {}),
        ...requestOptions.headers,
      },
    });
    if (response.status === 204) return null;
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = Object.assign(new Error(payload.error || "The request could not be completed."), { code: payload.code || "REQUEST_FAILED", status: response.status });
      throw error;
    }
    return payload;
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      const timeoutError = Object.assign(new Error("The API request timed out. Check your connection and try again."), { code: "REQUEST_TIMEOUT" });
      throw timeoutError;
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", abortFromCaller);
  }
}

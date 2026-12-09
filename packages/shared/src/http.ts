import { ApiError } from './errors';
import { env } from './config';

export interface ServiceRequest {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  internal?: boolean;
  timeoutMs?: number;
}

/**
 * Small service-to-service HTTP client. Every call is time-boxed and an
 * upstream failure surfaces as a 502 instead of hanging the caller.
 */
export async function callService<T>(baseUrl: string, path: string, options: ServiceRequest = {}): Promise<T> {
  const { method = 'GET', body, internal = true, timeoutMs = 5000 } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (internal) headers['x-internal-key'] = env('INTERNAL_API_KEY', 'dev-internal-key');

    const response = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const message = data?.error ?? `Upstream service returned ${response.status}`;
      throw new ApiError(response.status >= 500 ? 502 : response.status, message);
    }
    return data as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(502, `Service unavailable: ${baseUrl}${path}`);
  } finally {
    clearTimeout(timer);
  }
}

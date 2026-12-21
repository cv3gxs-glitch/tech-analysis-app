import { Capacitor, CapacitorHttp } from '@capacitor/core';

/** 原生 App 走 Capacitor 的原生 HTTP（沒有 CORS）；網頁版退回一般 fetch。 */
const isNative = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export interface HttpResult {
  status: number;
  body: string;
}

export async function httpGet(url: string, headers: Record<string, string> = {}, timeoutMs = 20000): Promise<HttpResult> {
  if (isNative()) {
    const res = await CapacitorHttp.get({
      url,
      headers: { Accept: 'application/json', ...headers },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
    return { status: res.status, body };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: ctrl.signal });
    return { status: resp.status, body: await resp.text() };
  } finally {
    clearTimeout(timer);
  }
}

export async function httpPost(url: string, payload: unknown, headers: Record<string, string> = {}, timeoutMs = 45000): Promise<HttpResult> {
  if (isNative()) {
    const res = await CapacitorHttp.post({
      url,
      headers: { 'Content-Type': 'application/json', ...headers },
      data: payload,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    const body = typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? '');
    return { status: res.status, body };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    return { status: resp.status, body: await resp.text() };
  } finally {
    clearTimeout(timer);
  }
}

export async function getJson<T>(url: string, headers?: Record<string, string>, timeoutMs?: number): Promise<T> {
  const { status, body } = await httpGet(url, headers, timeoutMs);
  if (status < 200 || status >= 300) {
    throw new Error(`資料來源回應 HTTP ${status}${body ? `：${body.slice(0, 120)}` : ''}`);
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error('資料來源回傳的內容不是 JSON');
  }
}

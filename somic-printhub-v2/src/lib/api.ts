// Token held strictly in JS memory (never persisted in localStorage/sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/api/')) {
    return `.${url}`;
  }
  return url;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let onUnauthorizedCallback: (() => void) | null = null;
export function setOnUnauthorized(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export async function apiRequest<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const finalUrl = resolveApiUrl(url);
  const headers = new Headers(options.headers || {});
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(finalUrl, { ...options, headers });
  if (res.status === 401 && authToken && !finalUrl.includes('api/auth/login')) {
    authToken = null;
    onUnauthorizedCallback?.();
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let msg = `Terjadi kesalahan (${res.status})`;
    if (contentType.includes('application/json')) {
      try {
        const data = await res.json();
        if (data?.error) msg = data.error;
      } catch {
        // ignore parse error
      }
    }
    throw new ApiError(msg, res.status);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export async function apiDownload(url: string, fallbackFileName: string): Promise<void> {
  const finalUrl = resolveApiUrl(url);
  const headers = new Headers();
  if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
  const res = await fetch(finalUrl, { headers });
  if (!res.ok) {
    let msg = `Gagal mengunduh file (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new ApiError(msg, res.status);
  }
  const blob = await res.blob();
  const disp = res.headers.get('content-disposition') || '';
  const m = disp.match(/filename="?([^"]+)"?/i);
  const fileName = m ? m[1] : fallbackFileName;
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

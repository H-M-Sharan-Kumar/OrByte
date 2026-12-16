/** Thin fetch wrapper for the OrByte API (same origin via the /api/v1 rewrite; cookies are sent automatically). */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
    credentials: 'same-origin',
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // OrByte errors are { error: { message } }; Better Auth errors are { message }.
    const message = body?.error?.message ?? body?.message ?? 'Something went wrong. Please try again.';
    throw new ApiError(res.status, message);
  }
  return (body && 'data' in body ? body.data : body) as T;
}

export const post = <T>(path: string, data: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(data) });

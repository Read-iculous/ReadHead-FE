import type { ApiErrorBody } from "@/shared/types/api";
import { API_ORIGIN, normalizeApiOrigin, tunnelHeaders } from "./config";
import { clearSession, readSession } from "./session";
import { activeRequest } from "./extensionPower";

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: ApiErrorBody,
    public retryAfter?: number,
    public requestId?: string,
  ) {
    super(body.detail);
    this.name = "ApiError";
  }
}
export async function responseError(response: Response): Promise<ApiError> {
  const value: unknown = await response.json().catch(() => null);
  const body =
    value &&
    typeof value === "object" &&
    "code" in value &&
    typeof value.code === "string" &&
    "detail" in value &&
    typeof value.detail === "string"
      ? (value as ApiErrorBody)
      : {
          code: "NETWORK_RESPONSE_ERROR",
          detail: "Không đọc được phản hồi từ máy chủ.",
        };
  const retry = response.headers.get("Retry-After");
  return new ApiError(
    response.status,
    body,
    retry ? Number(retry) : undefined,
    response.headers.get("X-Request-ID") || undefined,
  );
}
export async function currentIdentity() {
  const session = await readSession();
  if (!session)
    throw new ApiError(401, {
      code: "UNAUTHORIZED",
      detail: "Tạo hoặc kết nối hồ sơ để bắt đầu.",
    });
  return session;
}
export async function handleAuthError(
  error: ApiError,
  identity: string,
): Promise<void> {
  if (
    error.status === 401 &&
    ["UNAUTHORIZED", "USER_SUSPENDED"].includes(error.body.code)
  )
    await clearSession(identity);
}
interface RequestOptions extends Omit<RequestInit, "body"> {
  json?: unknown;
  public?: boolean;
  expectedIdentity?: string;
  apiOrigin?: string;
}
export async function api<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    json,
    public: isPublic,
    expectedIdentity,
    apiOrigin,
    ...init
  } = options;
  const session = isPublic ? null : await currentIdentity();
  if (expectedIdentity && session?.identity !== expectedIdentity)
    throw new DOMException("Session changed", "AbortError");
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (json !== undefined) headers.set("Content-Type", "application/json");
  if (session) headers.set("X-User-ID", session.userId);
  const origin = normalizeApiOrigin(
    session?.apiOrigin || apiOrigin || API_ORIGIN,
  );
  for (const [key, value] of Object.entries(tunnelHeaders(origin)))
    headers.set(key, value);
  const lifetime =
    path.startsWith("/ai/") ||
    (path.startsWith("/quiz/") && init.method === "POST")
      ? await activeRequest(init.signal)
      : null;
  try {
    let response: Response;
    try {
      if (session && (await readSession())?.identity !== session.identity)
        throw new DOMException("Session changed", "AbortError");
      lifetime?.signal.throwIfAborted();
      response = await fetch(`${origin}/api/v1${path}`, {
        ...init,
        ...(lifetime ? { signal: lifetime.signal } : {}),
        headers,
        body: json === undefined ? undefined : JSON.stringify(json),
        credentials: "omit",
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        throw error;
      throw new Error(
        "Không kết nối được backend. Kiểm tra mạng và địa chỉ API.",
      );
    }
    if (!response.ok) {
      const error = await responseError(response);
      if (session) await handleAuthError(error, session.identity);
      throw error;
    }
    const result =
      response.status === 204 ? undefined : ((await response.json()) as T);
    if (session && (await readSession())?.identity !== session.identity)
      throw new DOMException("Session changed", "AbortError");
    return result as T;
  } finally {
    lifetime?.release();
  }
}

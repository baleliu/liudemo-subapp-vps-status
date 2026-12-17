import { parseServiceInfoEnvelope, type PlatformConfigState, type VpsServiceState } from "./model.ts"

export type ServiceInfoFetchResult =
  | { kind: "ok"; state: VpsServiceState }
  | { kind: "unbound" }

export class PlatformRequestError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = "PlatformRequestError"
    this.status = status
    this.code = code
  }
}

async function readErrorPayload(response: Response): Promise<{ code?: string; message?: string }> {
  try {
    const data = await response.json() as unknown
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const obj = data as Record<string, unknown>
      return {
        code: typeof obj.error === "string" ? obj.error : undefined,
        message: typeof obj.message === "string" ? obj.message : undefined,
      }
    }
  } catch {
    // Non-JSON error body; fall back to HTTP status mapping.
  }
  return {}
}

function mapHttpError(status: number, fallback: string, serverMessage?: string, code?: string): PlatformRequestError {
  if (status === 401) return new PlatformRequestError("登录状态已失效，请重新登录后重试", status, code)
  if (status === 403) return new PlatformRequestError("当前账号无权查看该应用配置", status, code)
  if (status === 404) return new PlatformRequestError("未找到当前卡片绑定或配置已删除", status, code)
  if (status === 502 || status === 503 || status === 504) {
    return new PlatformRequestError(serverMessage || "暂时无法连接搬瓦工接口，请稍后重试", status, code)
  }
  return new PlatformRequestError(serverMessage || fallback, status, code)
}

export async function fetchPlatformConfig(signal?: AbortSignal): Promise<PlatformConfigState> {
  const response = await fetch("./_platform/config", {
    method: "GET",
    cache: "no-store",
    signal,
  })
  if (!response.ok) {
    const err = await readErrorPayload(response)
    throw mapHttpError(response.status, "读取配置失败，请稍后重试", err.message, err.code)
  }
  const payload = await response.json() as unknown
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new PlatformRequestError("配置数据格式异常，请稍后重试", 502)
  }
  const obj = payload as Record<string, unknown>
  if (
    typeof obj.bound !== "boolean"
    || (obj.mountId !== null && typeof obj.mountId !== "number")
    || typeof obj.configCount !== "number"
  ) {
    throw new PlatformRequestError("配置数据字段缺失，请稍后重试", 502)
  }
  return payload as PlatformConfigState
}

export async function fetchServiceInfo(fresh = false, signal?: AbortSignal): Promise<ServiceInfoFetchResult> {
  const url = fresh ? "./_platform/proxy/service-info?fresh=1" : "./_platform/proxy/service-info"
  const response = await fetch(url, {
    method: "GET",
    cache: "no-store",
    signal,
  })
  if (!response.ok) {
    const err = await readErrorPayload(response)
    if (response.status === 400 && err.code === "NO_CONFIG_BOUND") {
      return { kind: "unbound" }
    }
    throw mapHttpError(response.status, "获取流量状态失败，请稍后重试", err.message, err.code)
  }
  const envelope = await response.json() as unknown
  return { kind: "ok", state: parseServiceInfoEnvelope(envelope) }
}

export async function openPlatformConfig(): Promise<void> {
  const response = await fetch("./_platform/open-config", {
    method: "POST",
    cache: "no-store",
  })
  if (!response.ok) {
    const err = await readErrorPayload(response)
    throw mapHttpError(response.status, "无法打开配置弹窗，请稍后重试", err.message, err.code)
  }
}

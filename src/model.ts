export const GIB = 1073741824

export type UsageLevel = "normal" | "high" | "critical" | "suspended"

export interface ProxyEnvelope {
  status: number
  contentType?: string
  body?: unknown
  text?: string
  fetchedAt?: string
  cached?: boolean
}

export interface VpsServiceState {
  hostname: string
  vmType: string
  nodeLocation: string
  nodeDatacenter: string
  plan: string
  os: string
  primaryIp: string
  ramGiB: number
  diskGiB: number
  suspended: boolean
  totalBytes: number
  usedBytes: number
  remainingBytes: number
  totalGiB: number
  usedGiB: number
  remainingGiB: number
  percent: number
  resetTs: number
  resetDateText: string
  fetchedAtMs: number
  fetchedAtText: string
  cached: boolean
  level: UsageLevel
  statusLabel: string
}

export interface PlatformConfigSummary {
  id: number
  name: string
  summary?: Record<string, string>
}

export interface PlatformConfigState {
  applicationId: number
  mountId: number | null
  subappConfigId: number | null
  bound: boolean
  config: PlatformConfigSummary | null
  configCount: number
}

export function levelFor(percent: number, suspended: boolean): { level: UsageLevel; label: string } {
  if (suspended) return { level: "suspended", label: "已暂停" }
  if (percent >= 95) return { level: "critical", label: "流量告急" }
  if (percent >= 80) return { level: "high", label: "流量偏高" }
  return { level: "normal", label: "正常" }
}

export function formatGiB(value: number, decimals = 2): string {
  const safe = Number.isFinite(value) ? value : 0
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

export function formatPercent(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })
}

export function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "-"
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return "-"
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatCountdown(resetTsSec: number, nowMs = Date.now()): string {
  if (!Number.isFinite(resetTsSec) || resetTsSec <= 0) return "-"
  const diffSec = Math.floor(resetTsSec - nowMs / 1000)
  if (diffSec <= 0) return "已重置"
  const days = Math.floor(diffSec / 86400)
  const hours = Math.floor((diffSec % 86400) / 3600)
  const minutes = Math.floor((diffSec % 3600) / 60)
  const seconds = diffSec % 60
  if (days > 0) return `${days}天 ${hours}时 ${minutes}分`
  if (hours > 0) return `${hours}时 ${minutes}分 ${seconds}秒`
  if (minutes > 0) return `${minutes}分 ${seconds}秒`
  return `${seconds}秒`
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function requireNonNegativeNumber(raw: Record<string, unknown>, key: string, label: string): number {
  const value = raw[key]
  const num = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`搬瓦工接口缺少有效的${label}`)
  }
  return num
}

function parseMultiplier(raw: Record<string, unknown>): number {
  const value = raw.monthly_data_multiplier
  if (value === undefined || value === null || value === "") return 1
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error("搬瓦工接口流量倍率系数无效")
  }
  return num
}

function asNonNegativeNumber(value: unknown): number {
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  return Number.isFinite(num) && num > 0 ? num : 0
}

export function parseServiceInfoEnvelope(envelope: unknown): VpsServiceState {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new Error("搬瓦工返回的数据格式异常")
  }
  const res = envelope as ProxyEnvelope
  if (typeof res.status !== "number" || res.status < 200 || res.status >= 300) {
    throw new Error("搬瓦工接口返回异常，请稍后重试")
  }
  if (!res.body || typeof res.body !== "object" || Array.isArray(res.body)) {
    throw new Error("搬瓦工返回的数据内容无效")
  }
  const raw = res.body as Record<string, unknown>
  if (raw.error !== undefined && raw.error !== 0) {
    const detail = asText(raw.message) || String(raw.error)
    throw new Error(`搬瓦工接口返回错误：${detail}`)
  }

  const multiplier = parseMultiplier(raw)
  const totalBytes = requireNonNegativeNumber(raw, "plan_monthly_data", "流量配额") * multiplier
  const usedBytes = requireNonNegativeNumber(raw, "data_counter", "已用流量") * multiplier
  const remainingBytes = Math.max(0, totalBytes - usedBytes)
  const percent = totalBytes > 0 ? (usedBytes / totalBytes) * 100 : 0
  const totalGiB = totalBytes / GIB
  const usedGiB = usedBytes / GIB
  const remainingGiB = remainingBytes / GIB
  const resetTs = asNonNegativeNumber(raw.data_next_reset)
  const suspended = Boolean(raw.suspended)
  const { level, label } = levelFor(percent, suspended)

  const ips = Array.isArray(raw.ip_addresses)
    ? raw.ip_addresses.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : []

  const parsedFetchedMs = typeof res.fetchedAt === "string" ? Date.parse(res.fetchedAt) : NaN
  const fetchedAtMs = Number.isFinite(parsedFetchedMs) ? parsedFetchedMs : 0

  return {
    hostname: asText(raw.hostname),
    vmType: asText(raw.vm_type),
    nodeLocation: asText(raw.node_location),
    nodeDatacenter: asText(raw.node_datacenter),
    plan: asText(raw.plan),
    os: asText(raw.os),
    primaryIp: ips[0] ?? "",
    ramGiB: asNonNegativeNumber(raw.plan_ram) / GIB,
    diskGiB: asNonNegativeNumber(raw.plan_disk) / GIB,
    suspended,
    totalBytes,
    usedBytes,
    remainingBytes,
    totalGiB,
    usedGiB,
    remainingGiB,
    percent,
    resetTs,
    resetDateText: resetTs > 0 ? formatDateTime(resetTs * 1000) : "-",
    fetchedAtMs,
    fetchedAtText: fetchedAtMs > 0 ? formatDateTime(fetchedAtMs) : "-",
    cached: Boolean(res.cached),
    level,
    statusLabel: label,
  }
}

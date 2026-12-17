import { fetchPlatformConfig, fetchServiceInfo, openPlatformConfig } from "./client.ts"
import {
  formatCountdown,
  formatGiB,
  formatPercent,
  type PlatformConfigState,
  type VpsServiceState,
} from "./model.ts"

const AUTO_REFRESH_MS = 300_000
const RING_RADIUS = 74
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

function svgIcon(pathD: string, size = 14): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg"
  const svg = document.createElementNS(ns, "svg")
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("width", String(size))
  svg.setAttribute("height", String(size))
  svg.setAttribute("fill", "none")
  svg.setAttribute("stroke", "currentColor")
  svg.setAttribute("stroke-width", "2")
  svg.setAttribute("stroke-linecap", "round")
  svg.setAttribute("stroke-linejoin", "round")
  svg.setAttribute("aria-hidden", "true")
  const path = document.createElementNS(ns, "path")
  path.setAttribute("d", pathD)
  svg.appendChild(path)
  return svg
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function createRing(state: VpsServiceState): HTMLElement {
  const ns = "http://www.w3.org/2000/svg"
  const wrap = el("div", "vps-ring")
  const svg = document.createElementNS(ns, "svg")
  svg.setAttribute("viewBox", "0 0 168 168")

  const track = document.createElementNS(ns, "circle")
  track.setAttribute("class", "vps-track")
  track.setAttribute("cx", "84")
  track.setAttribute("cy", "84")
  track.setAttribute("r", String(RING_RADIUS))
  track.setAttribute("fill", "none")
  track.setAttribute("stroke-width", "10")

  const progress = document.createElementNS(ns, "circle")
  progress.setAttribute("class", "vps-progress")
  progress.setAttribute("cx", "84")
  progress.setAttribute("cy", "84")
  progress.setAttribute("r", String(RING_RADIUS))
  progress.setAttribute("fill", "none")
  progress.setAttribute("stroke-width", "10")
  progress.setAttribute("data-level", state.level)
  progress.setAttribute("stroke-dasharray", RING_CIRCUMFERENCE.toFixed(2))
  const ratio = Math.min(Math.max(state.percent, 0), 100) / 100
  progress.setAttribute("stroke-dashoffset", (RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2))

  svg.append(track, progress)

  const center = el("div", "vps-ring-center")
  const pct = el("div", "vps-pct")
  pct.append(el("span", undefined, formatPercent(state.percent)), el("span", "vps-pct-unit", "%"))
  center.append(pct, el("div", "vps-pct-label", "已用流量"))
  wrap.append(svg, center)
  return wrap
}

function createKv(label: string, value: string, accent = false): { root: HTMLElement; valueEl: HTMLElement } {
  const root = el("div", "vps-kv")
  const valueEl = el("div", accent ? "vps-kv-value accent" : "vps-kv-value", value)
  root.append(el("div", "vps-kv-label", label), valueEl)
  return { root, valueEl }
}

function formatCapacity(gib: number): string {
  if (!Number.isFinite(gib) || gib <= 0) return "-"
  if (gib < 1) return `${Math.round(gib * 1024)}M`
  return `${Number(gib.toFixed(1))}G`
}
function createUsageLine(state: VpsServiceState): HTMLElement {
  const usage = el("div", "vps-usage")
  const totalDigits = state.totalGiB >= 1000 ? 0 : 2
  usage.append(
    el("strong", undefined, formatGiB(state.usedGiB)),
    document.createTextNode(` / ${formatGiB(state.totalGiB, totalDigits)} GiB`),
  )
  return usage
}

export function mountVpsStatusApp(root: HTMLElement, mode: "full" | "preview"): () => void {
  let disposed = false
  let loading = false
  let countdownTimer: number | null = null
  let autoRefreshTimer: number | null = null
  let currentController: AbortController | null = null
  let lastSuccessMs = 0
  let activeConfig: PlatformConfigState | null = null
  let refreshButton: HTMLButtonElement | null = null

  function setRefreshing(busy: boolean) {
    loading = busy
    if (refreshButton) {
      refreshButton.disabled = busy
      if (mode === "full") {
        refreshButton.textContent = busy ? "刷新中…" : "立即刷新"
      }
    }
  }

  function clearCountdown() {
    if (countdownTimer !== null) {
      window.clearInterval(countdownTimer)
      countdownTimer = null
    }
  }

  function renderHeader(titleText: string, subtitleText: string, badgeLevel: string, badgeText: string, configName?: string, veid?: string, showReturn?: boolean) {
    const header = el("header", "vps-header")
    const titles = el("div", "vps-titles")
    const titleRow = el("div", "vps-title-row")

    if (showReturn) {
      const back = el("a", "vps-icon-btn")
      back.href = "./preview.html"
      back.setAttribute("aria-label", "返回预览卡片")
      back.title = "返回预览卡片"
      back.appendChild(svgIcon("M21 3l-7 7m0-6v6h6M3 21l7-7m0 6v-6H4"))
      titleRow.appendChild(back)
    }

    titleRow.appendChild(el("h1", "vps-hostname", titleText))
    if (configName) {
      titleRow.appendChild(el("span", "vps-chip", configName))
    }
    if (veid) {
      titleRow.appendChild(el("span", "vps-chip", `VEID ${veid}`))
    }
    titles.appendChild(titleRow)
    if (subtitleText) {
      titles.appendChild(el("div", "vps-location", subtitleText))
    }

    const actions = el("div", "vps-header-actions")
    const badge = el("span", "vps-badge", badgeText)
    badge.setAttribute("data-level", badgeLevel)
    actions.appendChild(badge)

    if (mode === "preview") {
      const refreshBtn = el("button", "vps-icon-btn")
      refreshBtn.type = "button"
      refreshBtn.setAttribute("aria-label", "立即刷新")
      refreshBtn.title = "立即刷新"
      refreshBtn.disabled = loading
      refreshBtn.appendChild(svgIcon("M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"))
      refreshBtn.addEventListener("click", () => void refresh(true))
      refreshButton = refreshBtn
      actions.appendChild(refreshBtn)

      const expand = el("a", "vps-icon-btn")
      expand.href = "./index.html#preview"
      expand.setAttribute("aria-label", "展开详情")
      expand.title = "展开详情"
      expand.appendChild(svgIcon("M15 3h6v6M21 3l-7 7M9 21H3v-6m0 6 7-7"))
      actions.appendChild(expand)
    }

    header.append(titles, actions)
    return header
  }

  function renderLoading() {
    clearCountdown()
    refreshButton = null
    root.replaceChildren()
    const card = el("section", "vps-card")
    card.appendChild(renderHeader("VPS 流量状态", "正在加载配置与流量数据…", "offline", "读取中", undefined, undefined, mode === "full" && window.location.hash === "#preview"))
    const box = el("div", "vps-state-box")
    box.appendChild(el("div", "vps-state-desc", "正在读取最新流量数据…"))
    card.appendChild(box)
    root.appendChild(card)
  }

  function renderUnbound(config: PlatformConfigState) {
    clearCountdown()
    refreshButton = null
    root.replaceChildren()
    const card = el("section", "vps-card")
    const canOpenBind = config.mountId !== null
    card.appendChild(renderHeader(
      "VPS 流量状态",
      canOpenBind ? "当前卡片尚未绑定配置" : "尚未绑定具体配置",
      "offline",
      "未绑定",
      undefined,
      undefined,
      mode === "full" && window.location.hash === "#preview",
    ))

    const box = el("div", "vps-state-box")
    box.appendChild(el("div", "vps-state-title", "尚未绑定搬瓦工配置"))
    box.appendChild(el(
      "div",
      "vps-state-desc",
      canOpenBind
        ? (config.configCount > 0
            ? "请选择已有配置或新建搬瓦工 API 配置后查看实时流量。"
            : "请先添加搬瓦工 API 配置并绑定到当前卡片。")
        : "请在桌面面板中挂载本应用卡片并绑定具体 VPS 配置后查看。",
    ))
    if (canOpenBind) {
      const btn = el("button", "vps-btn vps-btn-primary", "去绑定配置")
      btn.type = "button"
      btn.addEventListener("click", () => {
        void openPlatformConfig().catch(err => {
          renderError(err instanceof Error ? err.message : "无法打开配置弹窗")
        })
      })
      box.appendChild(btn)
    }
    card.appendChild(box)
    root.appendChild(card)
  }

  function renderError(message: string) {
    clearCountdown()
    refreshButton = null
    root.replaceChildren()
    const card = el("section", "vps-card")
    const configName = activeConfig?.config?.name
    const veid = activeConfig?.config?.summary?.veid
    card.appendChild(renderHeader("VPS 流量状态", configName ? `配置：${configName}` : "连接异常", "offline", "异常", undefined, veid, mode === "full" && window.location.hash === "#preview"))

    const box = el("div", "vps-state-box")
    box.appendChild(el("div", "vps-state-title", "获取流量状态失败"))
    box.appendChild(el("div", "vps-state-desc error", message))
    const actions = el("div", "vps-footer-right")
    const retry = el("button", "vps-btn vps-btn-primary", "重新获取")
    retry.type = "button"
    retry.addEventListener("click", () => void refresh(true))
    actions.appendChild(retry)
    if (activeConfig !== null && activeConfig.mountId !== null) {
      const bind = el("button", "vps-btn", "切换配置")
      bind.type = "button"
      bind.addEventListener("click", () => {
        void openPlatformConfig().catch(err => {
          renderError(err instanceof Error ? err.message : "无法打开配置弹窗")
        })
      })
      actions.appendChild(bind)
    }
    box.appendChild(actions)
    card.appendChild(box)
    root.appendChild(card)
  }

  function renderData(state: VpsServiceState, config: PlatformConfigState) {
    clearCountdown()
    refreshButton = null
    root.replaceChildren()
    const card = el("section", "vps-card")
    const subtitle = [state.nodeLocation, state.nodeDatacenter].filter(Boolean).join(" · ") || "搬瓦工 VPS"
    const veid = config.config?.summary?.veid
    const showReturn = mode === "full" && window.location.hash === "#preview"

    card.appendChild(renderHeader(
      state.hostname || config.config?.name || "VPS 流量状态",
      subtitle,
      state.level,
      state.statusLabel,
      mode === "full" ? config.config?.name : undefined,
      mode === "full" ? veid : undefined,
      showReturn,
    ))

    const remainingKv = createKv("剩余流量", `${formatGiB(state.remainingGiB)} GiB`, true)
    const countdownKv = createKv("重置倒计时", formatCountdown(state.resetTs))

    if (mode === "preview") {
      const main = el("div", "vps-preview-main")
      const ringCol = el("div", "vps-preview-ring-col")
      ringCol.append(createRing(state), createUsageLine(state))

      const metrics = el("div", "vps-preview-metrics")
      const resetKv = createKv("重置日期", state.resetDateText)
      const ipKv = createKv("IP 地址", state.primaryIp || "-")
      metrics.append(remainingKv.root, countdownKv.root, resetKv.root, ipKv.root)

      main.append(ringCol, metrics)
      card.appendChild(main)
    } else {
      const ringSection = el("div", "vps-ring-section")
      ringSection.append(createRing(state), createUsageLine(state))
      card.appendChild(ringSection)

      const grid = el("div", "vps-grid")
      const resetKv = createKv("重置日期", state.resetDateText)
      const ipKv = createKv("IP 地址", state.primaryIp || "-")
      const osKv = createKv("操作系统", state.os || "-")
      const planText = `${state.plan || "-"} · ${formatCapacity(state.ramGiB)}/${formatCapacity(state.diskGiB)}`
      const planKv = createKv("套餐 / 配置", planText)
      grid.append(remainingKv.root, countdownKv.root, resetKv.root, ipKv.root, osKv.root, planKv.root)
      card.appendChild(grid)
    }

    const footer = el("footer", "vps-footer")
    const footerLeft = el("div", "vps-footer-left")
    const dot = el("span", "vps-dot")
    dot.setAttribute("data-level", state.level)
    const cacheTag = state.cached ? " · 缓存" : " · 实时"
    footerLeft.append(dot, el("span", undefined, `更新于 ${state.fetchedAtText}${cacheTag}`))

    const footerRight = el("div", "vps-footer-right")
    if (mode === "full") {
      if (config.mountId !== null) {
        const switchBtn = el("button", "vps-btn", "切换配置")
        switchBtn.type = "button"
        switchBtn.addEventListener("click", () => {
          void openPlatformConfig().catch(err => {
            renderError(err instanceof Error ? err.message : "无法打开配置弹窗")
          })
        })
        footerRight.appendChild(switchBtn)
      }
      const refreshBtn = el("button", "vps-btn", loading ? "刷新中…" : "立即刷新")
      refreshBtn.type = "button"
      refreshBtn.disabled = loading
      refreshBtn.addEventListener("click", () => void refresh(true))
      refreshButton = refreshBtn
      footerRight.appendChild(refreshBtn)
    }

    footer.append(footerLeft, footerRight)
    card.appendChild(footer)
    root.appendChild(card)

    if (state.resetTs > 0) {
      countdownTimer = window.setInterval(() => {
        countdownKv.valueEl.textContent = formatCountdown(state.resetTs)
      }, 1000)
    }
  }

  async function refresh(fresh: boolean) {
    if (disposed) return
    currentController?.abort()
    const controller = new AbortController()
    currentController = controller
    setRefreshing(true)
    if (lastSuccessMs === 0) {
      renderLoading()
    }
    try {
      const config = await fetchPlatformConfig(controller.signal)
      if (disposed || controller.signal.aborted) return
      activeConfig = config
      if (!config.bound) {
        lastSuccessMs = 0
        setRefreshing(false)
        renderUnbound(config)
        return
      }
      const res = await fetchServiceInfo(fresh, controller.signal)
      if (disposed || controller.signal.aborted) return
      if (res.kind === "unbound") {
        lastSuccessMs = 0
        setRefreshing(false)
        renderUnbound(config)
        return
      }
      lastSuccessMs = Date.now()
      setRefreshing(false)
      renderData(res.state, config)
    } catch (err) {
      if (disposed || controller.signal.aborted) return
      lastSuccessMs = 0
      setRefreshing(false)
      renderError(err instanceof Error ? err.message : "加载流量状态失败")
    } finally {
      if (currentController === controller) {
        setRefreshing(false)
      }
    }
  }

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible" && Date.now() - lastSuccessMs >= AUTO_REFRESH_MS) {
      void refresh(false)
    }
  }

  document.addEventListener("visibilitychange", onVisibilityChange)
  autoRefreshTimer = window.setInterval(() => {
    if (document.visibilityState === "visible") {
      void refresh(false)
    }
  }, AUTO_REFRESH_MS)

  void refresh(false)

  return () => {
    disposed = true
    currentController?.abort()
    clearCountdown()
    if (autoRefreshTimer !== null) {
      window.clearInterval(autoRefreshTimer)
      autoRefreshTimer = null
    }
    document.removeEventListener("visibilitychange", onVisibilityChange)
  }
}

import assert from "node:assert/strict"
import test from "node:test"
import { mountVpsStatusApp } from "../src/app.ts"

class FakeNode {
  tagName
  className = ""
  textContent = ""
  disabled = false
  type = ""
  href = ""
  title = ""
  children = []
  attrs = new Map()
  listeners = new Map()

  constructor(tagName) {
    this.tagName = tagName
  }

  setAttribute(k, v) { this.attrs.set(k, String(v)) }
  getAttribute(k) { return this.attrs.get(k) ?? null }
  appendChild(node) { this.children.push(node); return node }
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(...nodes) { this.children = [...nodes] }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }
  async click() {
    for (const fn of this.listeners.get("click") ?? []) {
      await fn()
    }
  }
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) {
    findAll(child, predicate, out)
  }
  return out
}

function setupDom(mockFetch) {
  const prev = {
    document: globalThis.document,
    window: globalThis.window,
    fetch: globalThis.fetch,
  }
  const intervals = []
  globalThis.document = {
    visibilityState: "visible",
    createElement: tag => new FakeNode(tag),
    createElementNS: (_ns, tag) => new FakeNode(tag),
    createTextNode: text => ({ textContent: String(text), children: [] }),
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  globalThis.window = {
    location: { hash: "" },
    setInterval: (_fn, ms) => { intervals.push(ms); return intervals.length },
    clearInterval: () => {},
  }
  globalThis.fetch = mockFetch
  return () => {
    globalThis.document = prev.document
    globalThis.window = prev.window
    globalThis.fetch = prev.fetch
  }
}

test("mountVpsStatusApp enables refresh button after load and triggers fresh=1 on click", async () => {
  const urls = []
  const cleanup = setupDom(async input => {
    const url = String(input)
    urls.push(url)
    if (url.includes("/_platform/config")) {
      return new Response(JSON.stringify({
        applicationId: 1, mountId: 10, subappConfigId: 20, bound: true,
        config: { id: 20, name: "洛杉矶 DC6", summary: { veid: "2092336" } }, configCount: 1,
      }), { status: 200 })
    }
    return new Response(JSON.stringify({
      status: 200,
      fetchedAt: "2026-12-17T02:00:00Z",
      cached: false,
      body: { error: 0, hostname: "la-dc6", plan_monthly_data: 107374182400, data_counter: 10737418240 },
    }), { status: 200 })
  })

  try {
    const root = new FakeNode("main")
    const unmount = mountVpsStatusApp(root, "full")
    await new Promise(r => setTimeout(r, 20))
    const refreshBtns = findAll(root, n => n.tagName === "button" && n.textContent === "立即刷新")
    assert.equal(refreshBtns.length, 1)
    assert.equal(refreshBtns[0].disabled, false)

    await refreshBtns[0].click()
    await new Promise(r => setTimeout(r, 20))
    assert.ok(urls.some(u => u.endsWith("/_platform/proxy/service-info?fresh=1")))
    unmount()
  } finally {
    cleanup()
  }
})

test("mountVpsStatusApp omits switch-config button when initial config fetch fails", async () => {
  const cleanup = setupDom(async () => new Response(null, { status: 401 }))
  try {
    const root = new FakeNode("main")
    const unmount = mountVpsStatusApp(root, "full")
    await new Promise(r => setTimeout(r, 20))
    const switchBtns = findAll(root, n => n.tagName === "button" && n.textContent === "切换配置")
    assert.equal(switchBtns.length, 0)
    unmount()
  } finally {
    cleanup()
  }
})

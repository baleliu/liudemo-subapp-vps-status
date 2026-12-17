import assert from "node:assert/strict"
import test from "node:test"
import { fetchPlatformConfig, fetchServiceInfo, openPlatformConfig } from "../src/client.ts"

test("fetchServiceInfo handles normal, fresh=1, unbound, and error without fallback", async () => {
  const originalFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method })
    if (String(input).endsWith("?fresh=1")) {
      return new Response(JSON.stringify({
        status: 200,
        body: { error: 0, hostname: "fresh-host", plan_monthly_data: 100, data_counter: 10 },
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    }
    if (String(input).includes("/_platform/proxy/service-info")) {
      return new Response(JSON.stringify({ error: "NO_CONFIG_BOUND" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (String(input).includes("/_platform/config")) {
      return new Response(JSON.stringify({
        applicationId: 1, mountId: 2, subappConfigId: null, bound: false, config: null, configCount: 0,
      }), { status: 200, headers: { "Content-Type": "application/json" } })
    }
    return new Response(null, { status: 204 })
  }

  try {
    const cfg = await fetchPlatformConfig()
    assert.equal(cfg.bound, false)
    assert.equal(cfg.mountId, 2)

    const unbound = await fetchServiceInfo(false)
    assert.equal(unbound.kind, "unbound")

    const fresh = await fetchServiceInfo(true)
    assert.equal(fresh.kind, "ok")
    assert.equal(fresh.state.hostname, "fresh-host")

    await openPlatformConfig()
    assert.equal(calls.at(-1)?.url, "./_platform/open-config")
    assert.equal(calls.at(-1)?.method, "POST")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("fetchServiceInfo throws explicit error on 502/401", async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "upstream timeout" }), { status: 502 })
  try {
    await assert.rejects(() => fetchServiceInfo(false), /upstream timeout/)
  } finally {
    globalThis.fetch = originalFetch
  }

  globalThis.fetch = async () => new Response(JSON.stringify({ wrong: true }), { status: 200 })
  try {
    await assert.rejects(() => fetchPlatformConfig(), /字段缺失/)
  } finally {
    globalThis.fetch = originalFetch
  }

  globalThis.fetch = async () => new Response(null, { status: 401 })
  try {
    await assert.rejects(() => fetchPlatformConfig(), /登录状态已失效/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

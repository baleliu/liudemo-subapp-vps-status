import assert from "node:assert/strict"
import test from "node:test"
import {
  GIB,
  formatCountdown,
  formatGiB,
  formatPercent,
  levelFor,
  parseServiceInfoEnvelope,
} from "../src/model.ts"

test("levelFor classifies normal, high, critical, and suspended states", () => {
  assert.deepEqual(levelFor(79.9, false), { level: "normal", label: "正常" })
  assert.deepEqual(levelFor(80.0, false), { level: "high", label: "流量偏高" })
  assert.deepEqual(levelFor(94.9, false), { level: "high", label: "流量偏高" })
  assert.deepEqual(levelFor(95.0, false), { level: "critical", label: "流量告急" })
  assert.deepEqual(levelFor(12.0, true), { level: "suspended", label: "已暂停" })
})

test("parseServiceInfoEnvelope computes GiB metrics and metadata accurately", () => {
  const state = parseServiceInfoEnvelope({
    status: 200,
    contentType: "application/json",
    fetchedAt: "2026-12-17T02:00:00Z",
    cached: true,
    body: {
      error: 0,
      hostname: "la-dc6",
      node_location: "Los Angeles",
      node_datacenter: "USCA_6",
      plan: "KVM_GIA",
      os: "debian-12",
      ip_addresses: ["45.78.1.2"],
      plan_ram: GIB,
      plan_disk: 20 * GIB,
      plan_monthly_data: 500 * GIB,
      data_counter: 425 * GIB,
      data_next_reset: 1797600000,
      suspended: false,
    },
  })
  assert.equal(state.hostname, "la-dc6")
  assert.equal(state.totalGiB, 500)
  assert.equal(state.usedGiB, 425)
  assert.equal(state.remainingGiB, 75)
  assert.equal(state.percent, 85)
  assert.equal(state.level, "high")
  assert.equal(state.statusLabel, "流量偏高")
  assert.equal(state.primaryIp, "45.78.1.2")
  assert.equal(state.cached, true)
  assert.equal(formatGiB(state.usedGiB), "425.00")
  assert.equal(formatPercent(state.percent), "85.0")
})

test("parseServiceInfoEnvelope applies monthly_data_multiplier and preserves empty fetchedAt", () => {
  const state = parseServiceInfoEnvelope({
    status: 200,
    contentType: "application/json",
    body: {
      error: 0,
      hostname: "hk-cn2",
      plan_monthly_data: 1500 * GIB,
      data_counter: 300 * GIB,
      monthly_data_multiplier: 0.33,
    },
  })
  assert.equal(Math.round(state.totalGiB * 100) / 100, 495)
  assert.equal(Math.round(state.usedGiB * 100) / 100, 99)
  assert.equal(state.percent, 20)
  assert.equal(state.fetchedAtMs, 0)
  assert.equal(state.fetchedAtText, "-")
})

test("parseServiceInfoEnvelope rejects upstream errors and missing traffic fields without fallback", () => {
  assert.throws(() => parseServiceInfoEnvelope({ status: 502, body: {} }), /异常/)
  assert.throws(
    () => parseServiceInfoEnvelope({ status: 200, body: { error: 700005, message: "Authentication failure" } }),
    /Authentication failure/,
  )
  assert.throws(() => parseServiceInfoEnvelope({ status: 200, body: { error: 0 } }), /流量配额/)
  assert.throws(() => parseServiceInfoEnvelope({ status: 200, body: { error: 0, plan_monthly_data: 100 } }), /已用流量/)
  assert.throws(
    () => parseServiceInfoEnvelope({ status: 200, body: { error: 0, plan_monthly_data: 100, data_counter: 10, monthly_data_multiplier: 0 } }),
    /倍率系数/,
  )
  assert.throws(() => parseServiceInfoEnvelope({ status: 200, text: "bad gateway" }), /数据内容无效/)
})

test("formatCountdown handles days, hours, minutes, seconds, and reset", () => {
  const baseMs = 1_700_000_000_000
  const baseSec = baseMs / 1000
  assert.equal(formatCountdown(baseSec + 2 * 86400 + 3 * 3600 + 15 * 60 + 9, baseMs), "2天 3时 15分")
  assert.equal(formatCountdown(baseSec + 4 * 3600 + 5 * 60 + 6, baseMs), "4时 5分 6秒")
  assert.equal(formatCountdown(baseSec + 12 * 60 + 34, baseMs), "12分 34秒")
  assert.equal(formatCountdown(baseSec + 9, baseMs), "9秒")
  assert.equal(formatCountdown(baseSec - 1, baseMs), "已重置")
})

import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { extname, resolve, sep } from "node:path"

const distDir = resolve(process.cwd(), "dist")
const port = Number(process.env.PORT || "7411")

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
}

function buildMockPayload(scenario) {
  const nowSec = Math.floor(Date.now() / 1000)
  const gib = 1073741824
  const total = 500 * gib
  const ratio = scenario === "critical" ? 0.962 : scenario === "high" ? 0.845 : 0.428
  return {
    status: 200,
    contentType: "application/json",
    fetchedAt: new Date().toISOString(),
    cached: false,
    body: {
      error: 0,
      hostname: "la-dc6-01.liudemo.cn",
      vm_type: "kvm",
      node_location: "Los Angeles, US",
      node_datacenter: "USCA_6 (CN2 GIA-E)",
      plan: "10G_KVM_GIA",
      os: "debian-12-x86_64",
      ip_addresses: ["45.78.12.34"],
      plan_ram: 1024 * 1024 * 1024,
      plan_disk: 20 * gib,
      plan_monthly_data: total,
      data_counter: Math.round(total * ratio),
      monthly_data_multiplier: scenario === "multiplier" ? 0.33 : 1,
      data_next_reset: nowSec + 2 * 86400 + 5 * 3600 + 18 * 60 + 42,
      suspended: scenario === "suspended",
    },
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${port}`)
  const scenario = url.searchParams.get("mock") || process.env.MOCK_SCENARIO || "normal"

  if (url.pathname === "/_platform/config") {
    const bound = scenario !== "unbound"
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
    res.end(JSON.stringify({
      applicationId: 101,
      mountId: 501,
      subappConfigId: bound ? 1001 : null,
      bound,
      configCount: bound ? 2 : 0,
      config: bound ? { id: 1001, name: "洛杉矶 DC6", summary: { veid: "2092336" } } : null,
    }))
    return
  }

  if (url.pathname === "/_platform/open-config" && req.method === "POST") {
    res.writeHead(204, { "Cache-Control": "no-store" })
    res.end()
    return
  }

  if (url.pathname === "/_platform/proxy/service-info") {
    if (scenario === "unbound") {
      res.writeHead(400, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      res.end(JSON.stringify({ error: "NO_CONFIG_BOUND" }))
      return
    }
    if (scenario === "error") {
      res.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      res.end(JSON.stringify({ message: "上游搬瓦工接口连接超时" }))
      return
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
    res.end(JSON.stringify(buildMockPayload(scenario)))
    return
  }

  const filePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1)
  const resolved = resolve(distDir, filePath)
  if (resolved !== distDir && !resolved.startsWith(distDir + sep)) {
    res.writeHead(404)
    res.end()
    return
  }
  try {
    const content = await readFile(resolved)
    res.writeHead(200, {
      "Content-Type": mimeTypes[extname(resolved)] || "application/octet-stream",
      "Cache-Control": "no-store",
    })
    res.end(content)
  } catch {
    res.writeHead(404)
    res.end("Not Found")
  }
})

server.listen(port, "127.0.0.1", () => {
  console.log(`VPS 流量状态本地调试地址：http://127.0.0.1:${port}/index.html`)
  console.log(`预览卡片地址：http://127.0.0.1:${port}/preview.html`)
})

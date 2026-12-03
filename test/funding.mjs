// Functional test for the funding tools. KuCoin is fully mocked via a fetch
// stub that only answers the paths KuCoin Futures really serves, so a call to
// a non-existent path (the former /api/v1/contract/funding-fees) fails here
// the same way it failed in production.
process.env.MCP_AUTH_KEY = "testkey";
process.env.MCP_BRAIN_KEY = "brainkey";
process.env.MCP_DEBUG = "false";
process.env.KUCOIN_API_KEY = "k";
process.env.KUCOIN_API_SECRET = "s";
process.env.KUCOIN_API_PASSPHRASE = "p";

const PAYMENT = {
  id: 1472387374042586, symbol: "XBTUSDTM", timePoint: 1731470400000, fundingRate: 6.41e-4,
  markPrice: 87139.92, positionQty: 1, positionCost: 87.13992, funding: -0.05585669,
  settleCurrency: "USDT", marginMode: "ISOLATED",
};
const RATE = { symbol: "XBTUSDTM", fundingRate: 0.000072, timepoint: 1731470400000 };

const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  calls.push({ method: init.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: init.headers });
  const ok = (data) => new Response(JSON.stringify({ code: "200000", data }), {
    status: 200, headers: { "Content-Type": "application/json" },
  });
  if (u.pathname === "/api/v1/funding-history") return ok({ dataList: [PAYMENT], hasMore: false });
  if (u.pathname === "/api/v1/contract/funding-rates") return ok([RATE]);
  if (u.pathname === "/api/v1/funding-rate/XBTUSDTM/current") return ok({ symbol: ".XBTUSDTMFPI8H", value: 0.000072 });
  return new Response(JSON.stringify({ code: "404", msg: "Not Found" }), { status: 404 });
};

const mod = await import("../api/mcp.ts");
const handler = mod.default;

async function call(name, args, key = "testkey") {
  calls.length = 0;
  const res = await handler(new Request("https://example.test/mcp?format=raw", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MCP-Auth-Key": key },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
  return { status: res.status, body: JSON.parse(await res.text()) };
}

let failures = 0;
function check(label, cond, detail) {
  console.log((cond ? "PASS" : "FAIL") + "  " + label + (cond ? "" : "  -> " + JSON.stringify(detail)));
  if (!cond) failures++;
}
const text = (r) => JSON.stringify(r.body);

// --- getFundingHistory: settled funding fees per payment -------------------
{
  const r = await call("getFundingHistory", { symbol: "XBTUSDTM" });
  const c = calls[0];
  check("getFundingHistory hits /api/v1/funding-history", c?.path === "/api/v1/funding-history" && c?.method === "GET", calls);
  check("getFundingHistory sends only the symbol by default", JSON.stringify(c?.query) === JSON.stringify({ symbol: "XBTUSDTM" }), c?.query);
  check("getFundingHistory request is signed", !!c?.headers?.["KC-API-SIGN"] && c?.headers?.["KC-API-KEY"] === "k", c?.headers);
  check("getFundingHistory returns the payments", !r.body.error && text(r).includes("-0.05585669") && text(r).includes("hasMore"), r.body);
}
{
  await call("getFundingHistory", {
    symbol: "XBTUSDTM", startAt: 1731000000000, endAt: 1732000000000, maxCount: 50, offset: 1472387374042586, forward: false, reverse: "true",
  });
  const q = calls[0]?.query;
  check("getFundingHistory forwards range and paging", q?.startAt === "1731000000000" && q?.endAt === "1732000000000" &&
    q?.maxCount === "50" && q?.offset === "1472387374042586" && q?.forward === "false" && q?.reverse === "true", q);
}
{
  await call("getFundingHistory", { symbol: "XBTUSDTM", from: 1731000000, to: 1732000000 });
  const q = calls[0]?.query;
  check("getFundingHistory accepts legacy from/to in seconds", q?.startAt === "1731000000000" && q?.endAt === "1732000000000" &&
    q?.from === undefined && q?.to === undefined, q);
}
{
  const r = await call("getFundingHistory", { symbol: "XBTUSDTM", startAt: "yesterday" });
  check("getFundingHistory rejects a non-numeric timestamp without calling KuCoin", calls.length === 0 && text(r).includes("Invalid timestamp"), r.body);
}
{
  const r = await call("getFundingHistory", {});
  check("getFundingHistory requires a symbol", calls.length === 0 && text(r).includes("symbol is required"), r.body);
}

// --- getFundingRateHistory: public rate per settlement ---------------------
{
  const r = await call("getFundingRateHistory", { symbol: "XBTUSDTM", from: 1731000000000, to: 1732000000000 });
  const c = calls[0];
  check("getFundingRateHistory hits /api/v1/contract/funding-rates", c?.path === "/api/v1/contract/funding-rates", calls);
  check("getFundingRateHistory forwards the range", c?.query?.from === "1731000000000" && c?.query?.to === "1732000000000", c?.query);
  check("getFundingRateHistory returns the rates", !r.body.error && text(r).includes("timepoint"), r.body);
}
{
  const before = Date.now();
  await call("getFundingRateHistory", { symbol: "XBTUSDTM" });
  const q = calls[0]?.query;
  const to = Number(q?.to), from = Number(q?.from);
  check("getFundingRateHistory defaults to the last 7 days", to >= before && to <= Date.now() && to - from === 7 * 24 * 60 * 60 * 1000, q);
}

// --- surrounding behaviour --------------------------------------------------
{
  const r = await call("getFundingRate", { symbol: "XBTUSDTM" });
  check("getFundingRate still works", calls[0]?.path === "/api/v1/funding-rate/XBTUSDTM/current" && !r.body.error, r.body);
}
{
  const a = await call("getFundingHistory", { symbol: "XBTUSDTM" }, "brainkey");
  const b = await call("getFundingRateHistory", { symbol: "XBTUSDTM" }, "brainkey");
  check("brain key may read both funding tools", !a.body.error && text(a).includes("dataList") && !b.body.error && text(b).includes("timepoint"), [a.body, b.body]);
}
{
  const res = await handler(new Request("https://example.test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MCP-Auth-Key": "testkey" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  }));
  const names = JSON.parse(await res.text()).result.tools.map((t) => t.name);
  check("tools/list advertises both funding history tools", names.includes("getFundingHistory") && names.includes("getFundingRateHistory"), names);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);

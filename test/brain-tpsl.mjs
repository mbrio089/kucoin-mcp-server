// Brain orders never carry a linked take-profit/stop-loss pair (EDEN 13.12.2026).
// Entry: st-orders with the stop-loss only, take-profit as a reduce-only limit
// after the fill. Replacement stops: resting orders on /api/v1/orders.
// KuCoin is fully mocked via a fetch stub — no network call reaches the exchange.
process.env.MCP_AUTH_KEY = "adminkey";
process.env.MCP_BRAIN_KEY = "brainkey";
process.env.MCP_DEBUG = "false";
process.env.KUCOIN_API_KEY = "k";
process.env.KUCOIN_API_SECRET = "s";
process.env.KUCOIN_API_PASSPHRASE = "p";
process.env.BRAIN_TP_FILL_WAIT_MS = "0";

let S;
function reset() {
  process.env.BRAIN_TRADING_ENABLED = "true";
  S = {
    equity: 1000, available: 900,
    positions: [], stops: [], active: [], done: [], hist: [],
    tickers: { ETHUSDTM: 2000, XBTUSDTM: 80000 },
    posts: [], deletes: [],
    entryState: { isActive: false, filledSize: 37, status: "done" },
    rejectTp: false, rejectStop: false,
  };
}
const contracts = [
  { symbol: "XBTUSDTM", quoteCurrency: "USDT", settleCurrency: "USDT", status: "Open", isInverse: false, multiplier: 0.001, lotSize: 1, tickSize: 0.1, maxOrderQty: 1000000, turnoverOf24h: 900e6 },
  { symbol: "ETHUSDTM", quoteCurrency: "USDT", settleCurrency: "USDT", status: "Open", isInverse: false, multiplier: 0.01, lotSize: 1, tickSize: 0.01, maxOrderQty: 1000000, turnoverOf24h: 300e6 },
];

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const p = u.pathname;
  const method = (init.method || "GET").toUpperCase();
  const ok = (data, code = "200000") => new Response(JSON.stringify({ code, data, msg: code === "200000" ? undefined : "rejected" }), { status: 200, headers: { "Content-Type": "application/json" } });
  if (p === "/api/v1/account-overview") return ok({ accountEquity: S.equity, availableBalance: S.available });
  if (p === "/api/v1/contracts/active") return ok(contracts);
  if (p === "/api/v1/positions") return ok(S.positions.map((x) => ({ isOpen: true, ...x })));
  if (p === "/api/v1/position") {
    const pos = S.positions.find((x) => x.symbol === u.searchParams.get("symbol"));
    return ok({ symbol: u.searchParams.get("symbol"), currentQty: pos ? pos.currentQty : 0, positionSide: "BOTH" });
  }
  if (p === "/api/v1/stopOrders") {
    const sym = u.searchParams.get("symbol");
    return ok({ items: S.stops.filter((s) => !sym || s.symbol === sym).map((s) => ({ isActive: true, ...s })) });
  }
  if (p === "/api/v1/orders" && method === "GET") {
    const st = u.searchParams.get("status"), sym = u.searchParams.get("symbol");
    return ok({ items: (st === "active" ? S.active : S.done).filter((o) => !sym || o.symbol === sym) });
  }
  if (p === "/api/v1/history-positions") return ok({ items: S.hist });
  if (p === "/api/v1/ticker") return ok({ price: String(S.tickers[u.searchParams.get("symbol")]) });
  if (p === "/api/v1/orders/ENTRY_1" && method === "GET") return ok({ id: "ENTRY_1", ...S.entryState });
  if (p.startsWith("/api/v1/orders/") && method === "DELETE") { S.deletes.push(p.split("/").pop()); return ok({ cancelledOrderIds: [p.split("/").pop()] }); }
  if ((p === "/api/v1/st-orders" || p === "/api/v1/orders") && method === "POST") {
    const body = JSON.parse(init.body);
    S.posts.push({ path: p, body });
    // KuCoin rule (ZEC 15.12.2026, code 100001): remark only letters, digits, '_' and '-', max 100.
    if ("remark" in body && !/^[A-Za-z0-9_-]{1,100}$/.test(String(body.remark))) {
      S.badRemarks = (S.badRemarks || 0) + 1;
      return ok(null, "100001");
    }
    if (p === "/api/v1/st-orders") return ok({ orderId: "ENTRY_1", clientOid: body.clientOid });
    if (body.stop && S.rejectStop) return ok(null, "300000");
    if (!body.stop && S.rejectTp) return ok(null, "300000");
    return ok({ orderId: body.stop ? "STOP_" + S.posts.length : "TP_" + S.posts.length, clientOid: body.clientOid });
  }
  throw new Error("unexpected fetch in test: " + method + " " + u);
};

const handler = (await import("../api/mcp.ts")).default;
async function call(name, args, key = "brainkey") {
  const res = await handler(new Request("https://example.test/mcp?format=raw", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MCP-Auth-Key": key },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }));
  return { status: res.status, body: JSON.parse(await res.text()) };
}
let failures = 0;
function check(label, cond, detail) {
  console.log((cond ? "PASS" : "FAIL") + "  " + label + (cond ? "" : "  -> " + JSON.stringify(detail).slice(0, 700)));
  if (!cond) failures++;
}
const msg = (r) => JSON.stringify(r.body);
const refused = (r, needle) => msg(r).includes("BRAIN_GATEWAY") && (!needle || msg(r).includes(needle));
const st = () => S.posts.filter((x) => x.path === "/api/v1/st-orders");
const ords = () => S.posts.filter((x) => x.path === "/api/v1/orders");

const ethLong = (o = {}) => ({
  clientOid: "hx_ETHUSDTM_long_1", symbol: "ETHUSDTM", side: "buy", type: "market",
  leverage: 5, riskPercentage: 1.5, triggerStopDownPrice: "1960", triggerStopUpPrice: "2080", stopPriceType: "MP", ...o,
});
const ethShort = (o = {}) => ({
  clientOid: "hx_ETHUSDTM_short_1", symbol: "ETHUSDTM", side: "sell", type: "market",
  leverage: 5, riskPercentage: 1.5, triggerStopUpPrice: "2040", triggerStopDownPrice: "1920", stopPriceType: "MP", ...o,
});

// E1 long market entry: stop-loss attached, take-profit separate limit
reset();
let r = await call("addStopOrder", ethLong());
check("E1 Einstieg über st-orders", st().length === 1, S.posts);
check("E1 Stop-Loss bleibt angehängt", st()[0]?.body.triggerStopDownPrice === "1960", st()[0]?.body);
check("E1 kein verknüpftes Ziel an der Börse", st()[0] && !("triggerStopUpPrice" in st()[0].body), st()[0]?.body);
check("E1 Ziel im Vermerk der Einstiegsorder (KuCoin-tauglich)", st()[0]?.body.remark === "TP_2080d00", st()[0]?.body);
check("E1 Vermerk der Ziel-Order KuCoin-tauglich", ords()[0]?.body.remark === "tp-of_hx_ETHUSDTM_long_1", ords()[0]?.body);
const tp1 = ords()[0]?.body;
check("E1 Ziel als Limit-Order", tp1?.type === "limit" && tp1?.side === "sell" && tp1?.price === "2080.00" && !tp1?.stop, tp1);
check("E1 Ziel reduce-only, GTC, Größe = Fill", tp1?.reduceOnly === true && tp1?.timeInForce === "GTC" && tp1?.size === 37, tp1);
check("E1 Ziel-clientOid hx_tp_", /^hx_tp_ETHUSDTM_[0-9a-z]+$/.test(tp1?.clientOid || "") && tp1.clientOid.length <= 40, tp1?.clientOid);
check("E1 Antwort meldet Ziel platziert", r.body.takeProfitOrder?.status === "placed" && r.body.data?.orderId === "ENTRY_1", r.body);
check("E1 Antwort: linkedTakeProfit false", r.body.brainGateway?.linkedTakeProfit === false && r.body.brainGateway?.size === 37, r.body.brainGateway);

// E2 short: stop-loss up attached, take-profit buy limit
reset(); S.entryState.filledSize = 20;
r = await call("addStopOrder", ethShort());
check("E2 Short: Stop-Loss oben angehängt, Ziel nicht", st()[0]?.body.triggerStopUpPrice === "2040" && !("triggerStopDownPrice" in st()[0].body), st()[0]?.body);
check("E2 Short: Ziel = Kauf-Limit 1920, Größe 20", ords()[0]?.body.side === "buy" && ords()[0]?.body.price === "1920.00" && ords()[0]?.body.size === 20, ords()[0]?.body);

// E3 resting limit entry: take-profit pending, nothing placed yet
reset(); S.entryState = { isActive: true, filledSize: 0, status: "open" };
r = await call("addStopOrder", ethLong({ type: "limit", price: "2000" }));
check("E3 ruhender Einstieg: Ziel ausstehend", r.body.takeProfitOrder?.status === "pending" && ords().length === 0, r.body);

// E4 entry finished without fill (IOC miss)
reset(); S.entryState = { isActive: false, filledSize: 0, status: "done" };
r = await call("addStopOrder", ethLong({ type: "limit", price: "2000", timeInForce: "IOC" }));
check("E4 ohne Fill kein Ziel", r.body.takeProfitOrder?.status === "not_placed" && ords().length === 0, r.body);

// E5 take-profit rejected: entry stands, stop-loss still protects
reset(); S.rejectTp = true;
r = await call("addStopOrder", ethLong());
check("E5 Ziel abgelehnt wird gemeldet, Einstieg steht", r.body.takeProfitOrder?.status === "failed" && r.body.data?.orderId === "ENTRY_1", r.body);

// E6 no take-profit given: no polling, no extra order
reset();
r = await call("addStopOrder", ethLong({ triggerStopUpPrice: undefined }));
check("E6 ohne Ziel nur der Einstieg", st().length === 1 && ords().length === 0 && r.body.takeProfitOrder?.status === "none", r.body);

// E7 tick rounding of the take-profit (long: towards the entry)
reset();
r = await call("addStopOrder", ethLong({ triggerStopUpPrice: "2080.009" }));
check("E7 Long-Ziel auf Tick abgerundet", ords()[0]?.body.price === "2080.00", ords()[0]?.body);

// E8 orphaned brain exits on a flat symbol are cancelled before the entry
reset();
S.active = [
  { id: "oldtp", symbol: "ETHUSDTM", clientOid: "hx_tp_ETHUSDTM_aaa", side: "sell", reduceOnly: true, isActive: true },
  { id: "foreign", symbol: "ETHUSDTM", clientOid: "pm_ETHUSDTM_x", side: "sell", reduceOnly: true, isActive: true },
  { id: "entry", symbol: "ETHUSDTM", clientOid: "hx_ETHUSDTM_long_0", side: "buy", reduceOnly: false, isActive: true },
];
S.stops = [{ id: "oldsl", symbol: "ETHUSDTM", clientOid: "hx_ETHUSDTM_sl_1", side: "sell", stop: "down", stopPrice: "1900", reduceOnly: true }];
r = await call("addStopOrder", ethLong());
check("E8 verwaiste hx_-Exits storniert", S.deletes.includes("oldtp") && S.deletes.includes("oldsl"), S.deletes);
check("E8 fremde Order und Einstieg bleiben", !S.deletes.includes("foreign") && !S.deletes.includes("entry"), S.deletes);
check("E8 Antwort nennt die Stornos", (r.body.brainGateway?.cancelledOrphanedExits || []).length === 2, r.body.brainGateway);

// E9 adding to an open position: nothing is cleaned up
reset();
S.positions = [{ symbol: "ETHUSDTM", currentQty: 5, avgEntryPrice: 1990, unrealisedPnl: 0, posMargin: 20, markPrice: 2000 }];
S.stops = [{ id: "sl5", symbol: "ETHUSDTM", clientOid: "hx_ETHUSDTM_sl_1", side: "sell", stop: "down", stopPrice: "1970", size: 5, reduceOnly: true }];
S.active = [{ id: "tp5", symbol: "ETHUSDTM", clientOid: "hx_tp_ETHUSDTM_aaa", side: "sell", reduceOnly: true, isActive: true }];
r = await call("addStopOrder", ethLong({ riskPercentage: 1 }));
check("E9 bei offener Position kein Aufräumen", S.deletes.length === 0 && st().length === 1, { d: S.deletes, b: r.body });

// --- replacement stops / later take-profits (reduce-only addStopOrder) ---
const ethPosLong = () => { S.positions = [{ symbol: "ETHUSDTM", currentQty: 37, avgEntryPrice: 2000, unrealisedPnl: 0, posMargin: 150, markPrice: 2010 }]; };
const ethPosShort = () => { S.positions = [{ symbol: "ETHUSDTM", currentQty: -20, avgEntryPrice: 2000, unrealisedPnl: 0, posMargin: 80, markPrice: 1990 }]; };

// P1 replacement stop for a long: resting stop-market, never st-orders
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_2", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, leverage: 5, stopPriceType: "MP", triggerStopDownPrice: "1975.004" });
const s1 = ords()[0]?.body;
check("P1 nicht über st-orders", st().length === 0, S.posts);
check("P1 ruhender Stop-Market", s1?.stop === "down" && s1?.type === "market" && s1?.side === "sell" && s1?.stopPriceType === "MP", s1);
check("P1 Stop auf Tick, zur engeren Seite gerundet", s1?.stopPrice === "1975.01", s1);
check("P1 reduce-only mit Größe, eigene clientOid", s1?.reduceOnly === true && s1?.size === 37 && s1?.clientOid === "hx_ETHUSDTM_sl_2", s1);
check("P1 Antwort: Stop platziert", r.body.stopOrder?.status === "placed" && r.body.brainGateway?.mode === "unlinked", r.body);

// P2 stop + take-profit in one call: two unlinked orders
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_3", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, stopPriceType: "MP", triggerStopDownPrice: "1980", triggerStopUpPrice: "2100" });
check("P2 zwei getrennte Orders", ords().length === 2 && ords()[0].body.stop === "down" && ords()[1].body.type === "limit" && !ords()[1].body.stop, ords());
check("P2 Ziel eigene clientOid hx_tp_", /^hx_tp_/.test(ords()[1]?.body.clientOid || "") && ords()[1]?.body.price === "2100.00", ords()[1]?.body);

// P3 stop already beyond the mark → refused, nothing sent
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_4", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, triggerStopDownPrice: "2015" });
check("P3 Stop jenseits Mark abgelehnt", refused(r, "beyond the mark") && S.posts.length === 0, r.body);

// P4 closeOrder stop on a short; take-profit sized to the position
reset(); ethPosShort();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_5", symbol: "ETHUSDTM", side: "buy", type: "market", closeOrder: true, triggerStopUpPrice: "2030", triggerStopDownPrice: "1950" });
check("P4 Short-Stop nach oben, closeOrder", ords()[0]?.body.stop === "up" && ords()[0]?.body.closeOrder === true && !("size" in ords()[0].body), ords()[0]?.body);
check("P4 Short-Ziel Kauf-Limit, Größe = Position", ords()[1]?.body.side === "buy" && ords()[1]?.body.size === 20 && ords()[1]?.body.reduceOnly === true, ords()[1]?.body);

// P5 stop rejected → no take-profit placed
reset(); ethPosLong(); S.rejectStop = true;
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_6", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, triggerStopDownPrice: "1980", triggerStopUpPrice: "2100" });
check("P5 Stop abgelehnt → kein Ziel", ords().length === 1 && r.body.stopOrder?.status === "failed", { posts: S.posts, b: r.body });

// P6 only a take-profit for an open long
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_tp_7", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, triggerStopUpPrice: "2100" });
check("P6 nur Ziel: Limit mit eigener clientOid", ords().length === 1 && ords()[0].body.type === "limit" && ords()[0].body.clientOid === "hx_ETHUSDTM_tp_7", ords());

// P7 no position → refused by the role check
reset();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_8", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, triggerStopDownPrice: "1980" });
check("P7 ohne Position abgelehnt", refused(r, "no open position") && S.posts.length === 0, r.body);

// P8 admin key with an hx_ reduce-only stop takes the same path
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_9", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, triggerStopDownPrice: "1980" }, "adminkey");
check("P8 Admin-Key: auch ruhender Stop", st().length === 0 && ords()[0]?.body.stop === "down", S.posts);

// P9 non-brain reduce-only addStopOrder (pm_) is unchanged
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "pm_ETHUSDTM_sl_1", symbol: "ETHUSDTM", side: "sell", type: "market", closeOrder: true, leverage: 2, stopPriceType: "MP", triggerStopDownPrice: "1980" }, "adminkey");
check("P9 pm_ unverändert über st-orders", st().length === 1 && ords().length === 0, S.posts);

// E10 ZEC 15.12.: brain remark plus take-profit -> one valid remark, entry accepted
reset();
r = await call("addStopOrder", ethShort({ remark: "hx_x_rs_ETHUSDTM" }));
check("E10 Brain-Vermerk + Ziel: Einstieg angenommen", r.body.data?.orderId === "ENTRY_1" && r.body.takeProfitOrder?.status === "placed" && !S.badRemarks, r.body);
check("E10 Vermerk = eigener Text + TP_", st()[0]?.body.remark === "hx_x_rs_ETHUSDTM_TP_1920d00", st()[0]?.body);

// E11 invalid characters in the brain's own remark are replaced, also without take-profit
reset();
r = await call("addStopOrder", ethLong({ triggerStopUpPrice: undefined, remark: "swing: 4h-Stop 47.623,1 (#1084)" }));
check("E11 ungültige Zeichen ersetzt", st()[0]?.body.remark === "swing_4h-Stop_47_623_1_1084" && !S.badRemarks, st()[0]?.body);

// E12 very long remark: take-profit note stays complete at the end, total <= 100
reset();
r = await call("addStopOrder", ethLong({ remark: "x".repeat(150) }));
const rm = st()[0]?.body.remark || "";
check("E12 langer Vermerk gekürzt, Ziel-Vermerk vollständig", rm.length <= 100 && rm.endsWith("_TP_2080d00") && !S.badRemarks, rm);

// P10 replacement stop + take-profit with an invalid remark: both orders get a valid one
reset(); ethPosLong();
r = await call("addStopOrder", { clientOid: "hx_ETHUSDTM_sl_9", symbol: "ETHUSDTM", side: "sell", type: "market", size: 37, reduceOnly: true, leverage: 5, stopPriceType: "MP", triggerStopDownPrice: "1975", triggerStopUpPrice: "2100", remark: "trail: 4h close" });
check("P10 Stop + Ziel trotz ungültigem Vermerk platziert", r.body.stopOrder?.status === "placed" && r.body.takeProfitOrder?.status === "placed" && !S.badRemarks, r.body);
check("P10 Vermerk bereinigt", ords()[0]?.body.remark === "trail_4h_close" && ords()[1]?.body.remark === "trail_4h_close", ords().map((o) => o.body.remark));

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures ? 1 : 0);

/**
 * selfcafe.jp の見張り（2026-12-21 社長「しばらくチェックしておいて」。制作会社は「何も変えてない」）。
 * 12/20 朝から、この仕組み（Cloud Run 東京）からだけ selfcafe.jp が時間切れ。同じ Google Cloud でも Cloud Build からは開ける。
 * 30 分おきに robots.txt を取りに行き、つながる⇔つながらないが変わったときだけ社長DMに 1 通。
 * そのときの接続元の IP（api.ipify.org で調べる）も添える（制作会社・ヘテムルに調べてもらう手がかり）。
 * 状態は Firestore の config（siteWatch）。/admin/site-watch で今の状態と直近の記録を見られる。
 */
const URL_ = 'https://selfcafe.jp/robots.txt';
const IP_URL = 'https://api.ipify.org';
const EVERY_MS = 30 * 60 * 1000;
const KEEP = 48; // 直近の記録（30 分おきで 1 日ぶん）

const jst = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(5, 16).replace('-', '/').replace('T', ' ');

async function probe(http) {
  const t0 = Date.now();
  let ok = false; let detail = '';
  try {
    const r = await http.get(URL_, { timeout: 15000, responseType: 'text', validateStatus: () => true, headers: { 'User-Agent': 'Mozilla/5.0 (threads-bot)' } });
    ok = r.status < 500;
    detail = `HTTP ${r.status}`;
  } catch (e) {
    detail = e.code || e.message || 'エラー';
  }
  const ms = Date.now() - t0;
  let ip = '';
  try { ip = String((await http.get(IP_URL, { timeout: 5000, responseType: 'text' })).data || '').trim().slice(0, 45); } catch (e) { ip = '不明'; }
  return { ok, detail, ms, ip };
}

/**
 * 30 分たっていれば 1 回試す。force で間隔を無視。
 * @returns {Promise<{checked:boolean, state:object, notified?:string}>}
 */
async function runSiteWatch({ store, notify, http = require('axios'), now = () => Date.now(), force = false }) {
  const prev = (await store.getConfig('siteWatch')) || null;
  const t = Number(now()); // server の now は Date を返す
  if (!force && prev && prev.lastCheck && t - prev.lastCheck < EVERY_MS) return { checked: false, state: prev };
  const r = await probe(http);
  const rec = { at: t, ok: r.ok, detail: r.detail, ms: r.ms, ip: r.ip };
  const log = [...((prev && prev.log) || []), rec].slice(-KEEP);
  const was = prev ? prev.status : null;
  const status = r.ok ? 'up' : 'down';
  const since = was === status && prev.since ? prev.since : t;
  const state = { status, since, lastCheck: t, log };
  await store.setConfig('siteWatch', state);
  let text = null;
  if (was === null) {
    text = r.ok
      ? `🔎 selfcafe.jp の見張りを始めました。いまはつながります（${r.detail}・${(r.ms / 1000).toFixed(1)}秒、接続元 ${r.ip}）。切れたらお知らせします。`
      : `🔎 selfcafe.jp の見張りを始めました。いまもつながりません（${r.detail}、接続元 ${r.ip}）。戻ったらお知らせします。`;
  } else if (was !== status) {
    text = r.ok
      ? `✅ selfcafe.jp にまたつながりました（${jst(t)}、接続元 ${r.ip}）。止まっていたのは ${jst(prev.since)} から。公式の写真・告知も次の回から元に戻ります。`
      : `⚠ selfcafe.jp にまたつながらなくなりました（${jst(t)}、${r.detail}、接続元 ${r.ip}）。公式は写真なしで出します。`;
  }
  if (text && notify) {
    try { await notify.owner(text); } catch (e) { console.error('[threads] SITE_WATCH_NOTIFY_FAILED', e.message); }
  }
  console.log(`[threads] SITE_WATCH status=${status} detail=${r.detail} ms=${r.ms} ip=${r.ip}${text ? ' notified' : ''}`);
  return { checked: true, state, ...(text ? { notified: text } : {}) };
}

module.exports = { runSiteWatch, probe, EVERY_MS };

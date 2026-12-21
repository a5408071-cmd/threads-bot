/**
 * セルフカフェ公式アカウントの見回り（/cron/tick の中で趣味用のあとに走る。2026-10-28 社長「セルフカフェのいいところを毎日ポスト 画像はHPの画像」）。
 *   1 日 5 本（7〜9時・10:30〜12:30・13:30〜15:30・16:30〜18:30・19:30〜21:30）。ふだんは店名を出さない全店共通の話、新着の告知だけ店名入り（下の compose）。
 *   店舗ページの事実と写真（HP のギャラリー）で本文を書いて投稿する。写真は selfcafe.jp の URL をそのまま Meta に渡す。
 *   鍵がまだ無い（公式アカウントを接続していない）ときは黙って何もしない（趣味用の見回りを赤くしない）。
 *   社長 DM への写し・知らせは先頭に【公式】を付ける。
 */
const slots = require('./slots');
const personaCafe = require('./personaCafe');
const { announcementDate, factsText } = require('./cafeSite');
const SHOP_INTRO_FROM = '2026-11-08'; // 既存店の紹介を始める日（新店の告知が一段落してから。CAFE_SHOP_INTRO_FROM で上書き）
const { daysLeft, REFRESH_BEFORE_DAYS } = require('./tick');

// 1 日 5 本（2026-10-29 社長「毎日5投稿いける」）。窓どうしを 90 分あけて、間隔の下限（slots の MIN_GAP_MIN）を必ず守れるようにしてある
// 2026-11-20 社長「拡散性」→ 10/29〜11/19 の数字（新店告知を除く表示の中央値）は 朝7-9時 87・昼10-12時 42・午後13-15時 119・夕16-18時 65・夜19-21時 40。
//   夜をやめて、朝・昼・午後に寄せた（窓を 1 時間にして 90 分あける）
const CAFE_WINDOWS = [
  { from: 7 * 60, to: 8 * 60 },
  { from: 9 * 60 + 30, to: 10 * 60 + 30 },
  { from: 12 * 60, to: 13 * 60 },
  { from: 14 * 60 + 30, to: 15 * 60 + 30 },
  { from: 17 * 60, to: 18 * 60 },
];
const RECENT_POSTS = 14;
const LABEL = '【公式】';
const CAFE_BANNED = ['鈴木大基', 'ウッドデザインパーク', 'wooddesignpark', 'wood-designpark'];
const TOKEN_ALERT_HOURS = 12;
const QUOTES_KEEP = 300; // 覚えておく名言の数
const QUOTES_IN_PROMPT = 80; // AI に見せる数（新しい方から）
const ANNOUNCE_DAYS = 2; // 同じ記事を何回告知するか（CAFE_ANNOUNCE_DAYS で上書き）。2026-10-29 社長「3日は多いな 2回までにしよう」
const ANNOUNCE_PER_DAY = 2; // 1 日に告知する本数の上限（5 本のうち。CAFE_ANNOUNCE_PER_DAY）
// ふだんの回で店名・駅名を書いたら書き直し（写真の看板から拾うことがあるため。プロンプトだけに頼らない）
const STORE_NAME_RE = /セルフカフェ\s*[^\s、。！？!?「」]{1,12}店/;
const STATION_RE = /「[^」]+」駅|[一-龥ァ-ヶ][一-龥ぁ-んァ-ヶー]{0,7}駅/g; // 藤が丘駅・南柏駅・「栄」駅
const GENERIC_STATION_RE = /(最寄り?|主要|ターミナル|各|近く|大きな|乗換|乗り換え)駅$|[のはをにでとやも]/; // 一般語と、助詞をまたいだ取りすぎは除く
// 名言の回は 1 行目で名言を紹介してから（2026-10-29 社長「名言急に言い出すと変なので…」→ 2026-11-02「今日は名言編ですはちょっと変だな 今日の紹介したい名言、明日から頑張れる名言みたいな紹介文にして」）
function quoteCheck(text) {
  const first = String(text || '').trim().split('\n')[0];
  // 2026-11-19 社長「いつも同じ感じで変」→ 1 行目に「名言」の字は求めない（言った人・場面の短い前置きでよい）。名言から急に始めないのは続ける
  if (/名言編/.test(first) || /^[「『]/.test(first) || [...first].length > 30) return { ok: false, reason: '名言の回は 1 行目を短い前置き（30字以内。言った人や場面に触れる一文。毎回ちがう形）にして、名言は 2 行目から「」で引く（「名言編」は使わない）' };
  return noStoreCheck(text);
}

// 名言がスポーツ選手（とくに野球）ばかりになるのを止める（2026-12-06 社長「名言野球多くない？後スポーツ」。11/19〜12/3 の名言 11 本のうち 9 本がスポーツ、うち 6 本が野球）。
// 名言の回の前置きと 2 行目までを見る。直近 SPORTS_QUOTE_LOOKBACK 本の名言にスポーツが 1 本でもあれば、スポーツの名言は書き直し
const SPORTS_RE = /野球|安打|本塁打|ホームラン|打席|打者|投手|捕手|試合|連続出場|メジャー|WBC|五輪|オリンピック|金メダル|選手|監督|サッカー|テニス|ゴルフ|ボクシング|マラソン|陸上|水泳|競泳|ラグビー|バスケ|NBA|フィギュア|柔道|相撲|横綱|F1|優勝/;
const SPORTS_QUOTE_LOOKBACK = 3;
const isSportsQuote = (text) => SPORTS_RE.test(String(text || '').trim().split('\n').slice(0, 3).join('\n'));
const recentSportsQuote = (recent = []) => (recent || []).filter((p) => p && p.type === 'quote').slice(0, SPORTS_QUOTE_LOOKBACK).some((p) => isSportsQuote(p.text));
function sportsQuoteCheck(recent = []) {
  const blocked = recentSportsQuote(recent);
  return (text) => (blocked && isSportsQuote(text) ? { ok: false, reason: '直近の名言にスポーツ選手が続いている。今回はスポーツ以外（経営者・科学者・作家・芸術家・冒険家など）の名言にする' } : { ok: true });
}

function noStoreCheck(text) {
  const s = String(text || '');
  const m = s.match(STORE_NAME_RE) || [...s.matchAll(STATION_RE)].find((x) => x[0].startsWith('「') || !GENERIC_STATION_RE.test(x[0]));
  return m ? { ok: false, reason: `ふだんの回なのに店名・駅名（${m[0]}）が入っている。特定の店・駅・地名は書かず全店共通の話にする` } : { ok: true };
}
// 告知・既存店の紹介で有料の設備（個室・会議室・会員専用エリア・コピー機）を案内しない（2026-11-05 社長「鶴見のOPEN案内出たけどそこで個室の案内はありえないわ」。
// 記事に「2名用の個室（2室）」とあり、それを主役に書いた）。記事や店舗ページにあっても書かせない
const PAID_RE = /個室|会議室|会員専用|コピー機|ブース/;
const PAID_NOTE = '個室・会議室・会員専用エリア・コピー機などの有料の設備は、記事や店舗ページにあっても書かない（告知の主役は Wi-Fi・電源・時間無制限・営業時間・場所）。';
function paidCheck(text) {
  const m = String(text || '').match(PAID_RE);
  return m ? { ok: false, reason: `有料の設備（${m[0]}）を書いている。${PAID_NOTE}` } : { ok: true };
}
// 問いかけで締めない（2026-11-09 社長「毎回質問系で終わるのがうざい」）。プロンプトだけに頼らず、最後の文が ？ で終わる案は書き直し
const QUESTION_END_RE = /[？?][\s」』）)！!〜~…\p{Extended_Pictographic}️]*$/u;
// 本文に AI の注意書き（「※投稿前に確認を」「検索の上限に達した」など）が混ざったら書き直し（2026-11-20 試し書きの名言の回で実際に出た。そのまま公開されるところだった）
const META_NOTE_RE = /投稿前に|確認をお願いします|確かめられませんでした|確認できませんでした|検索の(回数|上限)|差し替えます|^\s*-{3,}\s*$/m;
function noQuestionCheck(text) {
  if (META_NOTE_RE.test(String(text || ''))) return { ok: false, reason: '本文に注意書き・確認のお願いが混ざっている。投稿する本文だけを書く。名言の出典が確かめられないなら、確かめられる別の名言にする' };
  const last =String(text || '').trim().split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  return QUESTION_END_RE.test(last) ? { ok: false, reason: '最後が問いかけ（？）で終わっている。質問で締めず、言い切りで終える' } : { ok: true };
}
// 資格・試験のタグは試験の情報を載せた回（countdown）だけ（2026-11-09 社長）。他の型で付いたら型の既定のタグへ
const EXAM_TAG_RE = /資格|試験|簿記|共通テスト|センター|受験|宅建|国家/; // 「簿記3級」「共通テスト対策」などの表記ゆれも拾う
function examTagFix(w) {
  if (!w || !w.ok || !w.tag || w.type === 'countdown' || !(personaCafe.EXAM_TAGS.includes(w.tag) || EXAM_TAG_RE.test(w.tag))) return w;
  const d = personaCafe.DEFAULT_TAG[w.type];
  return { ...w, tag: d && !personaCafe.EXAM_TAGS.includes(d) ? d : personaCafe.FALLBACK_TAG };
}
// 投稿失敗のうち「メディアをダウンロードできませんでした」（code=1 sub=2207052）で、エラー文に出てきたこの投稿の写真 URL
function badPhotoUrls(w, error) {
  const e = String(error || '');
  if (!/2207052|ダウンロードできませんでした/.test(e)) return [];
  const mine = [...(w.photos || []).map((p) => p.url), ...(w.photo ? [w.photo.url] : [])].filter(Boolean);
  return [...new Set(mine.filter((u) => e.includes(u)))];
}
// 書き出しが毎回同じになるのを止める（2026-11-19 社長「店舗と文がいつも同じ感じで変」）。
// 決まり文句（実際に毎回出ていたもの）と、直近の投稿と書き出しの12字が同じものは書き直し
const STOCK_OPENING_RES = [
  [/にまつわる豆知識/, '「〜にまつわる豆知識をひとつ」'],
  [/豆知識をひとつ/, '「豆知識をひとつ」'],
  [/曜日に(読みたい|思い出したい|届けたい)/, '「〇曜日に読みたい〜」'],
  [/(読みたい|届けたい|押してくれる|くれる)、?[^。\n]{0,8}名言です/, '「〜の名言です」'],
  [/^[^。\n]{0,15}[区市町村]の「セルフカフェ[ 　]?/, '「〇〇区の『セルフカフェ ××店』は」'],
  [/^「セルフカフェ[ 　]?[^」]+」は、/, '「『セルフカフェ ××店』は、」'],
  // 2026-11-19 社長「テーブルのあいだに、木の仕切り板がすっと立っているお店です…こんなの絶対おかしいだろ」
  [/^[^。\n]*(お店|店)です[。！!🌿]/, '「〜なお店です。」（見た目の描写で書き出す形）'],
  // 2026-11-20 社長「拡散性を意識して」: 1 行目はタイムラインで指を止める一文。あいさつで始めない
  [/^(おはようございます|こんにちは|こんばんは|みなさん|皆さん)/, 'あいさつ'],
];
const openingOf = (t) => String(t || '').replace(/\s+/g, '').slice(0, 12);
function openingCheck(recentTexts = []) {
  const recentOpenings = new Set((recentTexts || []).map(openingOf).filter((o) => o.length >= 8));
  return (text) => {
    const first = String(text || '').trim().split('\n')[0] || '';
    for (const [re, label] of STOCK_OPENING_RES) if (re.test(first)) return { ok: false, reason: `書き出しが決まり文句（${label}）。1行目から中身（意外な事実・数字・名言そのもの・その店にしかない一点）で始め、毎回ちがう形にする` };
    if (recentOpenings.has(openingOf(text))) return { ok: false, reason: '書き出しが最近の投稿と同じ。ちがう書き出しにする' };
    return { ok: true };
  };
}
// 検査をつなぐ（先に落ちた理由を返す）
const allChecks = (...fs) => (text) => { for (const fn of fs) { const r = fn && fn(text); if (r && !r.ok) return r; } return { ok: true }; };
// HP へ案内するときのリンク（2026-11-02 社長「HP案内するときはリンク付けてあげるとより丁寧 その店舗のページね」）。
// 告知は店のページ（無ければ記事）、ふだんの回は本文で公式サイトに触れたときだけ。写真に使った店のページは付けない（話と関係ない）
const HP_MENTION_RE = /公式サイト|公式ホームページ|ホームページ|公式HP|HP|公式ページ/;
const POST_MAX = 500;
function withLink(w) {
  if (!w || !w.ok || w.linkUrl) return w; // メディア掲載はリンクのカードが付く
  const G = personaCafe.GUIDE_LINKS;
  let line = null;
  if ((w.type === 'newstore' || w.type === 'shop') && (w.storeUrl || w.announceUrl)) line = `▶ 店舗ページ ${w.storeUrl || w.announceUrl}`;
  else if (w.type === 'campaign' && (w.announceUrl || w.storeUrl)) line = `▶ 詳しくはこちら ${w.announceUrl || w.storeUrl}`;
  else if (w.type === 'howto' || w.type === 'facility') line = `▶ 使い方はこちら ${G.usage.url}`; // 説明の回は毎回使い方のページへ（2026-11-04）
  else if (HP_MENTION_RE.test(w.text)) {
    // 2026-11-02 社長「サブスクの時はサブスクのページ 使い方の時は使い方ページ 全体の案内の場合はTOPページ」
    if (w.type === 'membership' || /サブスク|会員|月額/.test(w.text)) line = `▶ サブスクの詳細 ${G.membership.url}`;
    else if (w.type === 'howto' || w.type === 'facility' || /使い方|利用方法|入り方/.test(w.text)) line = `▶ 使い方はこちら ${G.usage.url}`;
    else line = `▶ 公式サイト ${G.top.url}`;
  }
  if (!line) return w;
  const text = `${w.text.replace(/\s+$/, '')}\n\n${line}`;
  return text.length > POST_MAX ? w : { ...w, text };
}
// 付けたリンクの行は次の投稿を書くときに AI へ見せない（真似して URL を書くと書き直しになる）
const stripLink = (t) => String(t || '').replace(/\n*▶ [^\n]*https?:\/\/\S+\s*$/, '');

// 豆知識の使い回しを止める（2026-12-21 社長「これ前も言ってたよ」。直近 14 本しか見ておらず、コンセントの穴が 12/9・12/15・12/21、人工芝が 4 回など、6 日あけて同じ話が出ていた）
// 過去の豆知識の書き出しを AI に見せ、書いた文の書き出し 2 行が過去のどれかと似すぎていたら書き直し。
// 似ている度合いは漢字・カタカナ・英数の 2 文字の組の重なり（Dice）。実データで同じ話は 0.45 以上、違う話は 0.42 以下だった
const TRIVIA_LOOKBACK = 1000; // 見る投稿の数（全型。豆知識はこの中から拾う）
const TRIVIA_IN_PROMPT = 150; // AI に見せる過去の豆知識の数（新しい方から）
const TRIVIA_SIMILAR = 0.45;
const triviaHead = (text) => String(text || '').trim().split('\n').filter((l) => l.trim()).slice(0, 2).join(' ');
const triviaGrams = (text) => {
  const g = new Set();
  for (const run of triviaHead(text).match(/[一-龥々ァ-ヶーA-Za-z0-9０-９]+/g) || []) for (let i = 0; i + 1 < run.length; i++) g.add(run.slice(i, i + 2));
  return g;
};
function triviaSimilarity(a, b) {
  const A = triviaGrams(a);
  const B = triviaGrams(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return (2 * n) / (A.size + B.size);
}
function triviaRepeatCheck(pastTexts = []) {
  const past = (pastTexts || []).filter(Boolean);
  return (text) => {
    for (const p of past) {
      if (triviaSimilarity(text, p) >= TRIVIA_SIMILAR) return { ok: false, reason: `前に出した豆知識と同じ話になっている（「${triviaHead(p).slice(0, 40)}」）。まったく別のジャンル・別の事実にする` };
    }
    return { ok: true };
  };
}

const GENERAL_FACTS = '今回は特定の店を紹介しない回です。店名・駅名・地名・エリア名は書かない。個室ブース・会議室・会員専用エリア・コピー機は店によって無いので書かない。全店共通の事実（ドリンク 1 杯で時間無制限・Wi-Fi・電源・無人・月額のサブスク）の範囲で書く。写真から店名や場所を書かない。';

// 配分（weights）は毎日の見直し（cafeLearning）が決める。無ければ今までどおり均等＋仕事・勉強 2 倍
// 使い方・設備の回（2026-11-04 社長「使い方とか設備の説明とかの投稿もたまにはいれてね」）: 直近 GUIDE_EVERY 本に無ければ配分に関係なく次はどちらか（5 本/日なのでほぼ 1 日 1 本）
const GUIDE_TYPES = ['howto', 'facility'];
const GUIDE_EVERY = 4; // guide（下）を渡さないときだけの古い決まり
// 2026-11-19 社長「1-3すすめて」: 使い方・設備は週 1 本。直近 GUIDE_WINDOW_DAYS 日に出ていれば選ばない、出ていなければ次はどちらか
const GUIDE_WINDOW_DAYS = 7;
const GUIDE_LOOKBACK = 50; // 5 本/日 × 7 日を見られる数
// 毎日 1 本ずつ必ず出す型（2026-11-09 社長「偉人はもっと頻度あげて」「勉強や集中などのうんちくや豆知識系は毎日入れ込もう」）。
// todayTypes（今日すでに出した型）に無ければ、配分や使い方・設備の回より先に出す。直前と同じ型は続けない
const DAILY_TYPES = ['trivia', 'quote'];
function pickCafeType(recentTypes, rng = Math.random, weights = null, todayTypes = null, guide = null) {
  const recent = recentTypes || [];
  const guideBlocked = Boolean(guide && guide.allowed === false);
  if (Array.isArray(todayTypes)) {
    const due = DAILY_TYPES.filter((d) => !todayTypes.includes(d) && recent[0] !== d);
    if (due.length) return due[Math.floor(rng() * due.length)];
  }
  if (guide ? guide.due : (recent.length >= GUIDE_EVERY && !recent.slice(0, GUIDE_EVERY).some((x) => GUIDE_TYPES.includes(x)))) {
    // 久しく出ていない方（直近で先に見つかる方の反対）。どちらも見当たらなければ facility
    // 配分があれば、使い方と設備のどちらかを配分で選ぶ（毎日の見直しの判断を活かす）
    if (weights && typeof weights === 'object') {
      const g = GUIDE_TYPES.flatMap((x) => Array(Math.max(0, Math.round(Number(weights[x]) || 0))).fill(x));
      if (g.length) return g[Math.floor(rng() * g.length)];
    }
    const last = recent.find((x) => GUIDE_TYPES.includes(x));
    return last === 'facility' ? 'howto' : 'facility';
  }
  const avoid = new Set([...recent.slice(0, 2), ...(guideBlocked ? GUIDE_TYPES : [])]);
  if (weights && typeof weights === 'object') {
    const bag = (skip) => personaCafe.TYPES.filter((t) => !skip.has(t)).flatMap((t) => Array(Math.max(0, Math.round(Number(weights[t]) || 0))).fill(t));
    const pool = bag(avoid).length ? bag(avoid) : bag(new Set(guideBlocked ? GUIDE_TYPES : []));
    if (pool.length) return pool[Math.floor(rng() * pool.length)];
  }
  let pool = personaCafe.TYPES.filter((t) => !avoid.has(t));
  if (!pool.length) pool = personaCafe.TYPES.filter((t) => !guideBlocked || !GUIDE_TYPES.includes(t));
  pool = [...pool, ...pool.filter((t) => t === 'work' || t === 'study')]; // 仕事・勉強での使い方を 2 倍
  return pool[Math.floor(rng() * pool.length)];
}

async function runCafeTick({ env = process.env, store, threads, writer, notify, anthropic, site, now = () => new Date(), mode = 'live', replies = null, growth = null, learning = null, forcePost = false, forceType = null, draw = null }) {
  const t = now();
  const dateKey = slots.jstDateKey(t);
  const out = { ok: true, account: 'cafe', mode, dateKey, slots: null, due: null, posted: [], skipped: [], preview: null, token: null, replies: null, errors: [] };
  if (env.CAFE_ENABLED === 'false') return { ...out, disabled: true };
  const fail = (msg) => { out.errors.push(`${LABEL}${msg}`); out.ok = false; };
  const tell = async (text) => { try { await notify.owner(`${LABEL}${text}`); } catch (e) { console.error('[threads] CAFE_NOTIFY_THROW', e.message); } };

  let token = await store.getToken();
  const noToken = !token || !token.token;
  if (noToken && mode === 'live') return { ...out, noToken: true }; // まだ接続していない
  const left = noToken ? null : daysLeft(token.expiresAt, t);
  if (!noToken && !(left >= 0)) {
    fail('Threads の鍵が切れています');
    if (await store.alertDue('token-missing', TOKEN_ALERT_HOURS)) await tell('⚠ Threads の鍵が切れています。公式アカウントでログインしたブラウザで /oauth/start?account=cafe を開いて接続し直してください');
    return out;
  }
  if (!noToken) out.token = { daysLeft: left, refreshed: false, expiresAt: token.expiresAt };
  if (!noToken && left < REFRESH_BEFORE_DAYS) {
    try {
      const r = await threads.refreshToken(token.token);
      token = { ...token, token: r.token, expiresAt: r.expiresAt };
      await store.setToken(token);
      out.token = { daysLeft: daysLeft(r.expiresAt, t), refreshed: true, expiresAt: r.expiresAt };
    } catch (e) {
      fail(`鍵の更新に失敗: ${e.message}`);
      if (await store.alertDue('token-refresh', TOKEN_ALERT_HOURS)) await tell(`⚠ 鍵の更新に失敗しました（${e.message}）。残り ${left} 日`);
    }
  }

  const day = await store.ensureDay(dateKey, draw || (() => slots.drawSlots(dateKey, Math.random, { windows: CAFE_WINDOWS, oneLess: false })));
  out.slots = day.slots;
  const grace = Number(env.THREADS_SLOT_GRACE_MIN) || slots.DEFAULT_GRACE_MIN;
  const due = slots.dueSlot(day, t, { graceMin: grace });
  out.due = due;

  // 店名を出すのは公式サイトの新着（新店舗・キャンペーン）を告知する回だけ。1 日 1 本まで、同じ記事は 1 回（2026-10-29 社長）
  // 2026-10-29 社長「新店舗の情報は3日は続けて 文章は都度変更で」: 同じ記事を 1 日 1 回・ANNOUNCE_DAYS 日、告知は 1 日 ANNOUNCE_PER_DAY 本まで
  const announceDays = Number(env.CAFE_ANNOUNCE_DAYS) || ANNOUNCE_DAYS;
  const perDay = Number(env.CAFE_ANNOUNCE_PER_DAY) || ANNOUNCE_PER_DAY;
  const readAnnounced = async () => {
    const urls = ((await store.getConfig('announced')) || {}).urls || {};
    const out = {};
    for (const [u, v] of Object.entries(urls)) out[u] = !v ? { days: [], texts: [] } : typeof v === 'string' ? { days: [v], texts: [] } : Array.isArray(v) ? { days: v, texts: [] } : { days: v.days || [], texts: v.texts || [] }; // 旧形式（日付 1 つ・日付の並び）も読む
    return out;
  };
  const kindOf = (i) => (i.category === 'メディア掲載' ? 'media' : i.category === 'キャンペーン' ? 'campaign' : 'newstore');
  const pickAnnouncement = async ({ force = false, kind = null } = {}) => {
    if (env.CAFE_ANNOUNCE === 'false') return null;
    const done = await readAnnounced();
    const today = Object.values(done).filter((v) => v.days.includes(dateKey)).length;
    if (!force && today >= perDay) return null;
    const rec = (u) => done[u] || { days: [], texts: [] };
    const daysFor = (i) => (i.category === 'メディア掲載' ? 1 : announceDays); // メディア掲載の紹介は 1 回だけ
    // 新店は OPEN 前に 1 回・OPEN 当日以降に 1 回（同日 社長「基本オープン前とオープン後もしくは当日」）。OPEN 後に初めて見つけた店は OPEN 後の 1 回だけ
    const openOf = (i) => (kindOf(i) === 'newstore' ? announcementDate(i) : null);
    const phaseDone = (i) => {
      const d = openOf(i);
      if (!d) return false;
      const after = dateKey >= d;
      return rec(i.url).days.some((x) => (x >= d) === after);
    };
    const include = String(env.CAFE_ANNOUNCE_EXTRA_URLS || '').split(/[;,]/).map((u) => u.trim()).filter(Boolean); // 期間外でも告知する記事
    const items = (await site.pendingAnnouncements(dateKey, { include }))
      .filter((i) => !kind || kindOf(i) === kind) // 型を指定したら（type=media など）その種類の記事だけ
      .filter((i) => rec(i.url).days.length < daysFor(i) && (force || (!rec(i.url).days.includes(dateKey) && !phaseDone(i))))
      .map((i, k) => ({ i, k, openToday: openOf(i) === dateKey, started: rec(i.url).days.length > 0 }))
      .sort((x, y) => (Number(y.openToday) - Number(x.openToday)) || (Number(y.started) - Number(x.started)) || (x.k - y.k)) // OPEN 当日の記事 → 続きの記事 → 新しい記事
      .map((x) => x.i);
    if (!items.length) return null;
    const opened = kindOf(items[0]) === 'newstore' && (announcementDate(items[0]) || '9999') <= dateKey; // OPEN 当日・OPEN 済みの新店は写真を複数に
    const a = await site.announcement(items[0], { multi: opened });
    return a && { ...a, round: rec(items[0].url).days.length + 1, previous: rec(items[0].url).texts };
  };
  const markAnnounced = async (url, text) => {
    const cur = await readAnnounced();
    const r = cur[url] || { days: [], texts: [] };
    cur[url] = { days: r.days.includes(dateKey) ? r.days : [...r.days, dateKey], texts: [...r.texts, text].slice(-announceDays) };
    await store.setConfig('announced', { urls: cur });
  };

  // 既存店の紹介（2026-11-02 社長「新店舗終わったら既存店も順次やろうかね そこそこ伸びそう」→「なるべく新しい順に」）: 開始日以降、告知の無い日に 1 日 2 店（下）、新しい店から一周ずつ
  // 2026-11-02 社長「本数増やす？店舗情報が溜まりすぎてる」→ 本数は 5 のまま、既存店を 1 日 2 店（2 店目は夕方以降＝1 店目と離す）。CAFE_SHOP_PER_DAY・CAFE_SHOP_SECOND_FROM で変えられる
  // 2026-11-19 社長「店舗と文がいつも同じ感じで変」→ 1 日 1 店まで・前の紹介から CAFE_SHOP_GAP_DAYS 日（既定 3＝週 2 本ほど）あける
  const shopPerDay = () => Math.max(1, Number(env.CAFE_SHOP_PER_DAY) || 1);
  const shopGapDays = () => { const n = Number(env.CAFE_SHOP_GAP_DAYS); return Number.isFinite(n) && n >= 0 ? n : 3; };
  const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
  const SECOND_FROM = /^\d{2}:\d{2}$/.test(env.CAFE_SHOP_SECOND_FROM || '') ? env.CAFE_SHOP_SECOND_FROM : '16:00'; // 書式違い（9:00 など）は既定に戻す
  const SHOP_GAP_MIN = 180; // 1 店目が遅い枠で出た日も 3 時間はあける
  const hmMin = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
  const readShopConf = async () => (await store.getConfig('shopIntro')) || {};
  const readShopIntro = async () => (await readShopConf()).done || {};
  // その日に出した数（以前の記録は day が無いので done の今日の数も見る。一周のリセットで done が空になっても day で数え続ける）
  const shopCountToday = (conf) => Math.max(conf.day && conf.day.date === dateKey ? Number(conf.day.n) || 0 : 0, Object.values(conf.done || {}).filter((v) => v === dateKey).length);
  const pickShop = async ({ force = false, recent = [] } = {}) => {
    if (env.CAFE_SHOP_INTRO === 'false' && !force) return null;
    const conf = await readShopConf();
    const priority = Array.isArray(conf.priority) ? conf.priority.filter((u) => typeof u === 'string') : []; // 社長の指定（開始日・告知の日に関係なく先に出す）
    if (!force && !priority.length && dateKey < (env.CAFE_SHOP_INTRO_FROM || SHOP_INTRO_FROM)) return null;
    const done = conf.done || {};
    const n = shopCountToday(conf);
    if (!force && n >= shopPerDay()) return null;
    const lastDay = conf.day && /^\d{4}-\d{2}-\d{2}$/.test(String(conf.day.date || '')) ? conf.day.date : null;
    if (!force && !priority.length && lastDay && lastDay !== dateKey && daysBetween(lastDay, dateKey) < shopGapDays()) return null;
    if (!force && n >= 1 && slots.jstHm(t) < SECOND_FROM) return null;
    if (!force && n >= 1 && conf.day && conf.day.date === dateKey && conf.day.lastAt && hmMin(slots.jstHm(t)) - hmMin(conf.day.lastAt) < SHOP_GAP_MIN) return null;
    if (!force && !priority.length && Object.values(await readAnnounced()).some((v) => v.days.includes(dateKey))) return null; // 告知が出た日は既存店を出さない
    if (!site.nextShop) return null;
    const skip = recent.filter((p) => p.type === 'newstore' && p.storeUrl).map((p) => p.storeUrl); // 最近新店として告知した店は後回し
    return site.nextShop({ done: Object.keys(done), skip, today: dateKey, priority });
  };
  const markShopIntro = async (url, cycleDone) => {
    const conf = await readShopConf();
    const done = cycleDone ? {} : conf.done || {};
    const priority = (Array.isArray(conf.priority) ? conf.priority : []).filter((u) => u !== url);
    await store.setConfig('shopIntro', { done: { ...done, [url]: dateKey }, day: { date: dateKey, n: shopCountToday(conf) + 1, lastAt: slots.jstHm(t) }, ...(priority.length ? { priority } : {}) });
  };

  // 使い方・設備の回を出してよいか（直近 7 日に無ければ出してよく、その日の最初の機会に出す）
  const guideState = async () => {
    const since = t.getTime() - GUIDE_WINDOW_DAYS * 86400000;
    const week = (await store.recentPosts(GUIDE_LOOKBACK)).filter((p) => p.postedAt && new Date(p.postedAt).getTime() >= since);
    const posted = week.some((p) => GUIDE_TYPES.includes(p.type));
    return { allowed: !posted, due: !posted };
  };
  const compose = async () => withLink(await composeBody());
  const composeBody = async () => {
    if (site.setBadPhotos) { try { site.setBadPhotos(((await store.getConfig('badPhotos')) || {}).urls || []); } catch (e) { console.warn(`[threads] CAFE_BAD_PHOTOS_READ_FAILED ${e.message}`); } }
    const recent = (await store.recentPosts(RECENT_POSTS)).map((p) => ({ ...p, text: stripLink(p.text) }));
    // 毎日の見直しのメモと配分（無ければ今までどおり）
    let notes = '';
    let weights = null;
    if (learning) {
      try { notes = await learning.notesText(); } catch (e) { console.warn(`[threads] CAFE_NOTES_FAILED ${e.message}`); }
      try { weights = await learning.weightsFor(); } catch (e) { console.warn(`[threads] CAFE_WEIGHTS_FAILED ${e.message}`); }
    }
    const withNotes = (f) => (notes ? `${f}\n\n${notes}` : f);
    const wantAnnounce = !forceType || personaCafe.ANNOUNCE_TYPES.includes(forceType);
    let a = null;
    if (wantAnnounce) {
      try { a = await pickAnnouncement({ force: Boolean(forceType), kind: forceType && personaCafe.ANNOUNCE_TYPES.includes(forceType) ? forceType : null }); } catch (e) { console.warn(`[threads] CAFE_ANNOUNCE_FAILED ${e.message}`); }
    }
    if (forceType && personaCafe.ANNOUNCE_TYPES.includes(forceType) && !a) return { ok: false, reason: '告知できる新店舗・キャンペーン・メディア掲載の記事が無い', type: forceType };
    if (a) {
      const type = a.kind || (a.item.category === 'キャンペーン' ? 'campaign' : 'newstore');
      const total = type === 'media' ? 1 : announceDays;
      const facts = [
        `今回は公式サイト（selfcafe.jp）の「${a.item.category}」の記事を告知する回です。ここにある事実だけを使う（無い設備・数字・料金・条件は書かない）。`,
        `- 見出し: ${a.item.title}`,
        `- 記事の日付: ${a.item.date}`,
        ...(type === 'newstore' && announcementDate(a.item) === dateKey ? [`- 今日オープンの日（${dateKey}）。「本日オープン」として、もう使える店として紹介する。`] : []),
        ...(type === 'newstore' && (announcementDate(a.item) || '9999') < dateKey ? [`- この店は ${announcementDate(a.item)} にすでにオープンしている（今日は ${dateKey}）。「オープンします」「OPEN 予定」のような予定の書き方はせず、もう使える店として紹介する。`] : []),
        `- 本文:\n${a.text}`,
        ...(type === 'newstore' ? [PAID_NOTE] : []), // キャンペーン・メディアは会員向けなどの記事もあるので止めない
        `この記事の告知は ${a.round || 1} 回目（全 ${total} 回）。${(a.round || 1) > 1 ? ((a.previous || []).length ? '前回までの告知文と、書き出し・切り口・取り上げる事実の順番・使い方の例・締めを変える（同じ文・同じ言い回しは使わない）:' : '前回の告知とは書き出し・切り口・使い方の例を変える（前回の文は残っていない）。') : '1 回目なので、何がいつどこで始まるかを分かりやすく。'}`,
        ...(a.previous || []).map((p, k) => `  前回${k + 1}: ${stripLink(p).replace(/\n/g, ' ')}`),
      ].join('\n');
      const w = await writer.writePost({ type, recent: [...(a.previous || []).map(stripLink), ...recent.map((p) => p.text)], dateKey, env, anthropic, photo: a.photo, persona: personaCafe, facts: withNotes(facts), banned: CAFE_BANNED, check: type === 'newstore' ? allChecks(noQuestionCheck, paidCheck) : noQuestionCheck });
      return { ...w, photo: a.photo, ...(a.photos && a.photos.length >= 2 ? { photos: a.photos } : {}), storeUrl: a.shopUrl, storeName: a.storeName, announceUrl: a.item.url, ...(a.linkUrl ? { linkUrl: a.linkUrl } : {}) };
    }
    if (!forceType || forceType === 'shop') {
      let shop = null;
      try { shop = await pickShop({ force: forceType === 'shop', recent }); } catch (e) { console.warn(`[threads] CAFE_SHOP_FAILED ${e.message}`); }
      if (forceType === 'shop' && !shop) return { ok: false, reason: '紹介できる既存店が取れない', type: 'shop' };
      if (shop) {
        const facts = `今回は既存店を 1 店紹介する回です。店名・エリア・最寄駅を書いてよい。\n${factsText(shop.facts).split('\n').filter((l) => !l.startsWith('- 有料サービス')).join('\n')}\n${PAID_NOTE}`;
        const w = await writer.writePost({ type: 'shop', recent: recent.map((p) => p.text), dateKey, env, anthropic, photo: shop.photo, persona: personaCafe, facts: withNotes(facts), banned: CAFE_BANNED, check: allChecks(noQuestionCheck, paidCheck, openingCheck(recent.map((p) => p.text))) });
        // 書けなかったら（書き出しの検査などで3回とも落ちた）、その枠はふだんの回で出す。紹介済みにしないので、その店は次の機会にまた選ばれる（2026-11-19 レビュー指摘）
        if (w.ok || forceType === 'shop') return { ...w, photo: shop.photo, ...(shop.photos ? { photos: shop.photos } : {}), storeUrl: shop.url, storeName: shop.storeName, shopIntro: { url: shop.url, cycleDone: Boolean(shop.cycleDone) } };
        console.warn(`[threads] CAFE_SHOP_FALLBACK store=${shop.storeName} reason=${w.reason}`);
      }
    }
    const todayTypes = recent.filter((p) => p.postedAt && slots.jstDateKey(new Date(p.postedAt)) === dateKey).map((p) => p.type);
    // 使い方・設備の回は週 1 本（2026-11-19 社長。平均の表示が約 20 で一番少なかった）: 直近 7 日の投稿を見て決める
    let guide = { allowed: true, due: false };
    try { guide = await guideState(); } catch (e) { console.warn(`[threads] CAFE_GUIDE_STATE_FAILED ${e.message}`); }
    const type = forceType || pickCafeType(recent.map((p) => p.type), Math.random, weights, todayTypes, guide);
    // HP が読めなくても写真なしで出す（2026-12-21 社長「入れて」。12/20 から Google Cloud から selfcafe.jp が時間切れで「生成エラー」が続いた）
    let picked = { url: null, photo: null };
    try { picked = (await site.pickPhoto({ recentUrls: recent.map((p) => p.storeUrl).filter(Boolean) })) || picked; } catch (e) { console.warn(`[threads] CAFE_PHOTO_PICK_FAILED 写真なしで出す: ${e.message}`); }
    const writeGeneral = async (ty) => {
      let facts = GENERAL_FACTS;
      let pastTrivia = [];
      if (ty === 'trivia') {
        try { pastTrivia = (await store.recentPosts(TRIVIA_LOOKBACK)).filter((p) => p.type === 'trivia').map((p) => stripLink(p.text)); } catch (e) { console.warn(`[threads] CAFE_TRIVIA_HISTORY_FAILED ${e.message}`); }
        if (pastTrivia.length) facts += `\nこれまでに出した豆知識（同じ話題・同じ研究・同じ数字は二度と使わない。言い回しを変えても同じ事実ならだめ。まだ出していないジャンルから選ぶ）:\n${pastTrivia.slice(0, TRIVIA_IN_PROMPT).map((t) => `- ${triviaHead(t).slice(0, 70)}`).join('\n')}`;
      }
      if (ty === 'quote') {
        // 使った名言は二度と使わない（2026-10-29 見本で孔子・老子が続いた）
        const used = ((await store.getConfig('quotes')) || {}).used || [];
        facts += `\n名言は日本・海外の偉人、経営者・科学者・発明家・作家・画家・音楽家・映画監督・冒険家など幅広く選ぶ（孔子・老子のような定番ばかりにしない）。スポーツ選手（とくに野球）は時々だけにする（2026-12-06 社長「名言野球多くない？後スポーツ」）。${recentSportsQuote(recent) ? '直近の名言にスポーツ選手が入っているので、今回はスポーツ以外の人にする。' : ''}`;
        facts += `${used.length ? `\nこれまでに使った名言（同じ言葉は使わない。同じ人も直近 10 個に入っていれば避ける）:\n${used.slice(-QUOTES_IN_PROMPT).map((q) => `- ${q}`).join('\n')}` : ''}`;
      }
      return writer.writePost({ type: ty, recent: recent.map((p) => p.text), dateKey, env, anthropic, photo: picked.photo, persona: personaCafe, facts: withNotes(facts), banned: CAFE_BANNED, check: allChecks(noQuestionCheck, ty === 'quote' ? quoteCheck : noStoreCheck, ty === 'quote' ? sportsQuoteCheck(recent) : null, ty === 'trivia' ? triviaRepeatCheck(pastTrivia) : null, openingCheck(recent.map((p) => p.text))) });
    };
    let w = await writeGeneral(type);
    // 毎日枠（豆知識・名言）が書けなかったら、その枠は別の型で出す（失敗し続けて 1 日の枠が全部消えるのを防ぐ。レビュー指摘）
    if (!w.ok && !forceType && DAILY_TYPES.includes(type)) {
      let alt = null;
      for (let k = 0; k < 5 && (!alt || DAILY_TYPES.includes(alt)); k++) alt = pickCafeType(recent.map((p) => p.type), Math.random, weights, null, guide);
      if (DAILY_TYPES.includes(alt)) alt = 'work';
      console.warn(`[threads] CAFE_DAILY_FALLBACK type=${type} reason=${w.reason} alt=${alt}`);
      w = await writeGeneral(alt);
    }
    return { ...examTagFix(w), photo: picked.photo, storeUrl: picked.url, storeName: null };
  };

  const publish = async (w) => threads.publishPost({ token: token.token, userId: token.userId, text: w.text, ...(w.photos ? { imageUrls: w.photos.map((x) => x.url) } : w.photo ? { imageUrl: w.photo.url } : {}), ...(w.tag ? { topicTag: w.tag } : {}), ...(w.linkUrl ? { linkAttachment: w.linkUrl } : {}) });
  const record = async (w, r, extra = {}) => {
    // 公開できたら先に告知済みにする（後の保存で落ちても同じ記事を二度出さない）
    if (w.announceUrl) { try { await markAnnounced(w.announceUrl, w.text); } catch (e) { fail(`告知済みの記録に失敗: ${e.message}`); } }
    if (w.shopIntro) { try { await markShopIntro(w.shopIntro.url, w.shopIntro.cycleDone); } catch (e) { fail(`既存店の紹介の記録に失敗: ${e.message}`); } }
    if (w.type === 'quote') {
      const q = (String(w.text).match(/「[^」]{2,80}」。?[^。\n]{0,40}/) || [])[0];
      if (q) {
        try {
          const used = ((await store.getConfig('quotes')) || {}).used || [];
          await store.setConfig('quotes', { used: [...used, q].slice(-QUOTES_KEEP) });
        } catch (e) { fail(`名言の記録に失敗: ${e.message}`); }
      }
    }
    await store.savePost({ mediaId: r.mediaId, text: w.text, type: w.type, source: 'auto', permalink: r.permalink, postedAt: t.toISOString(), storeUrl: w.storeUrl, storeName: w.storeName, ...(w.tag ? { tag: w.tag } : {}), ...(w.photo ? { photoId: w.photo.id, photoName: w.photo.name } : {}), ...extra });
    out.posted.push({ mediaId: r.mediaId, permalink: r.permalink, type: w.type, store: w.storeName || '全店', ...(w.tag ? { tag: w.tag } : {}), ...extra });
    if (env.THREADS_COPY_TO_OWNER === 'true' || extra.manual) {
      await tell(`📝 投稿しました（${w.storeName || '全店'}・${w.type}${w.photos ? `・📷 HP ${w.photos.length}枚` : w.photo ? '・📷 HP' : ''}${w.tag ? `・#${w.tag}` : ''}）\n\n${w.text}\n\n→ ${r.permalink || '(リンク取得できず)'}`);
    }
  };

  if (mode === 'dry' || mode === 'test') {
    const w = await compose();
    if (!w.ok) { fail(`本文を作れなかった: ${w.reason}`); return out; }
    out.preview = { text: w.text, type: w.type, tag: w.tag || null, store: w.storeName || '全店', storeUrl: w.storeUrl, photoUrl: w.photo ? w.photo.url : null, ...(w.photos ? { photoUrls: w.photos.map((x) => x.url) } : {}) };
    if (mode === 'test') await tell(`（テスト。投稿はしていません）\n${w.storeName || '全店'}・型: ${w.type}\n\n${w.text}`);
    return out;
  }

  if (due && env.CAFE_AUTO_POST !== 'false') {
    const idx = due.index;
    const hm = day.slots[idx];
    if (due.status === 'late') {
      await store.markSkipped(dateKey, idx, `猶予超え（${hm}）`);
      out.skipped.push({ index: idx, reason: `猶予超え（${hm}）` });
    } else if (await store.claimSlot(dateKey, idx)) {
      let w = null;
      try { w = await compose(); } catch (e) { fail(`本文の生成でエラー: ${e.message}`); }
      if (!w || !w.ok) {
        const reason = w ? w.reason : '生成エラー';
        await store.markSkipped(dateKey, idx, reason);
        out.skipped.push({ index: idx, reason });
        await tell(`⚠ ${idx + 1} 本目（${hm}）は出せませんでした（${reason}）`);
      } else {
        let r = await publish(w);
        // Meta が写真を取りに来られなかった（sub=2207052）: その写真を二度と使わない印を付け、別の写真で 1 回だけ書き直して出す（2026-11-09 社長）
        const bad = !r.ok && r.stage === 'container' ? badPhotoUrls(w, r.error) : [];
        if (bad.length) {
          try {
            const cur = ((await store.getConfig('badPhotos')) || {}).urls || [];
            const urls = [...new Set([...cur, ...bad])];
            await store.setConfig('badPhotos', { urls });
            if (site.setBadPhotos) site.setBadPhotos(urls);
            console.warn(`[threads] CAFE_BAD_PHOTO ${bad.join(' ')} → 別の写真で書き直し`);
            const w2 = await compose();
            if (w2 && w2.ok) {
              const r2 = await publish(w2);
              if (r2.ok) { w = w2; r = r2; } else console.warn(`[threads] CAFE_BAD_PHOTO_RETRY_PUBLISH_FAILED ${r2.stage}: ${r2.error}`);
            } else console.warn(`[threads] CAFE_BAD_PHOTO_RETRY_COMPOSE_FAILED ${w2 ? w2.reason : '生成エラー'}`);
          } catch (e) { console.warn(`[threads] CAFE_BAD_PHOTO_RETRY_FAILED ${e.message}`); }
        }
        if (!r.ok) {
          await store.markSkipped(dateKey, idx, `投稿失敗: ${r.error}`);
          out.skipped.push({ index: idx, reason: `投稿失敗: ${r.error}` });
          fail(`投稿失敗（${r.stage}）: ${r.error}`);
          await tell(`⚠ ${idx + 1} 本目（${hm}）の投稿に失敗しました（${r.stage}: ${r.error}）`);
        } else {
          await store.markPosted(dateKey, idx, { mediaId: r.mediaId });
          await record(w, r, { index: idx });
          console.log(`[threads] CAFE_POSTED slot=${idx} type=${w.type} store=${w.storeName}`);
        }
      }
    }
  }

  if (forcePost && mode === 'live') {
    let w = null;
    try { w = await compose(); } catch (e) { fail(`本文の生成でエラー: ${e.message}`); }
    if (w && !w.ok) fail(`本文を作れなかった: ${w.reason}`);
    if (w && w.ok) {
      const r = await publish(w);
      if (!r.ok) fail(`投稿失敗（${r.stage}）: ${r.error}`);
      else await record(w, r, { manual: true });
    }
  }

  // 数字の記録（毎朝 7:00〜7:09。週次の分析は趣味用の型の話なので公式ではしない）。2026-11-02 社長「セルフカフェの方インサイト見ることできる？」
  if (growth && !noToken && mode === 'live') {
    const hm = slots.jstHm(t);
    if (hm >= '07:00' && hm < '07:10') {
      out.growth = {};
      try { out.growth.daily = await growth.daily(token); } catch (e) { fail(`数字の記録でエラー: ${e.message}`); }
    }
  }
  // 毎日の見直し（数字の記録のあと。2026-11-02 社長「伸ばす投稿を日々ブラッシュアップしていきたい」）
  if (learning && !noToken && mode === 'live') {
    const hm = slots.jstHm(t);
    if (hm >= '07:00' && hm < '07:10') {
      try { out.learning = await learning.daily(); } catch (e) { fail(`見直しでエラー: ${e.message}`); }
    }
  }

  if (replies && !noToken && slots.jstHm(t).slice(3) < '10') {
    try { out.replies = await replies.poll({ token: token.token, userId: token.userId }); } catch (e) { fail(`返信の取得でエラー: ${e.message}`); }
  }
  return out;
}

module.exports = { triviaRepeatCheck, triviaSimilarity, sportsQuoteCheck, isSportsQuote, openingCheck, GUIDE_TYPES, noQuestionCheck, examTagFix, DAILY_TYPES, runCafeTick, pickCafeType, noStoreCheck, quoteCheck, paidCheck, CAFE_WINDOWS, LABEL, CAFE_BANNED };

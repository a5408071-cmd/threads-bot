const { runCafeTick, pickCafeType, CAFE_WINDOWS } = require('../src/cafeTick');
const { drawSlots } = require('../src/slots');
const { memoryStore } = require('../src/store');

const at = (hm, d = '2026-10-29') => new Date(`${d}T${hm}:00+09:00`);
const TOKEN = { token: 'ctk', userId: 'cafe1', expiresAt: '2026-12-20T00:00:00.000Z' };
const NEWS_ITEM = { url: 'https://selfcafe.jp/newstore/1/', date: '2026-10-13', category: '新店舗情報', title: '岐阜県大垣市に「セルフカフェイオンタウン大垣店」10月31日(土)10:30OPEN' };
const ANNOUNCE = { item: NEWS_ITEM, text: 'イオンタウン大垣内に、Wi-Fi・電源完備の無人カフェがオープンします。営業時間：10:30～22:00', shopUrl: 'https://selfcafe.jp/shop/gifu/aeontown-ogaki/', storeName: 'セルフカフェイオンタウン大垣店', photo: null };
const PHOTO = { id: 'hp:x', url: 'https://selfcafe.jp/wp_control/wp-content/uploads/a.jpg', name: 'HP: セルフカフェ 藤が丘店', mediaType: 'image/jpeg', bytes: Buffer.from('i') };

function deps(over = {}) {
  const store = over.store || memoryStore({ now: () => over.now || at('11:20'), prefix: 'threads_cafe_' });
  return {
    store,
    threads: { publishPost: jest.fn(async () => ({ ok: true, mediaId: 'cm1', permalink: 'https://www.threads.net/@selfcafe/post/1' })), refreshToken: jest.fn() },
    writer: { writePost: jest.fn(async () => ({ ok: true, text: '藤が丘駅から徒歩2分の藤が丘店は…', type: 'store', attempts: 1, tag: 'セルフカフェ' })) },
    notify: { owner: jest.fn(async () => ({ ok: true })) },
    site: {
      pickPhoto: jest.fn(async () => ({ url: 'https://selfcafe.jp/shop/aichi/fujigaoka/', photo: PHOTO })),
      pendingAnnouncements: jest.fn(async () => over.news || []),
      announcement: jest.fn(async () => ANNOUNCE),
    },
    anthropic: {},
    env: { THREADS_COPY_TO_OWNER: 'true', ...(over.env || {}) },
    now: () => over.now || at('11:20'),
    draw: () => ({ slots: ['11:17', '18:41'] }),
    mode: over.mode || 'live',
  };
}

test('公式の枠は 1 日 5 本（朝・昼前・昼過ぎ・夕・夜。2026-10-29 社長「毎日5投稿いける」）、間は 90 分以上、1 本少ない日は無い', () => {
  for (let k = 0; k < 100; k++) {
    const { slots } = drawSlots('2026-10-29', () => ((k * 0.37) + 0.13) % 1, { windows: CAFE_WINDOWS, oneLess: false });
    expect(slots).toHaveLength(5);
    const mins = slots.map((s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)));
    for (let i = 1; i < mins.length; i++) expect(mins[i] - mins[i - 1]).toBeGreaterThanOrEqual(90);
    expect(slots[0] >= '07:00' && slots[4] <= '21:30').toBe(true);
  }
});

test('鍵が無ければ黙って何もしない（errors なし）', async () => {
  const d = deps();
  const r = await runCafeTick(d);
  expect(r).toMatchObject({ ok: true, noToken: true, errors: [] });
  expect(d.site.pickPhoto).not.toHaveBeenCalled();
});

test('ふだんの回は店名を出さない: 全店共通の事実だけ渡し、写真は HP のどこかの店の写真（店名は書かせない）。写しに【公式】', async () => {
  const d = deps();
  await d.store.setToken(TOKEN);
  const r = await runCafeTick(d);
  expect(r.posted).toEqual([expect.objectContaining({ mediaId: 'cm1' })]);
  const call = d.writer.writePost.mock.calls[0][0];
  expect(call.persona.SYSTEM).toMatch(/公式 Threads/);
  expect(call.facts).toMatch(/特定の店を紹介しない/);
  expect(call.facts).not.toMatch(/藤が丘/);
  expect(['newstore', 'campaign', 'store', 'area']).not.toContain(call.type);
  expect(call.photo).toBe(PHOTO);
  expect(call.banned).toEqual(expect.arrayContaining(['鈴木大基']));
  expect(d.threads.publishPost).toHaveBeenCalledWith(expect.objectContaining({ token: 'ctk', userId: 'cafe1', imageUrl: PHOTO.url, topicTag: 'セルフカフェ' }));
  expect(d.notify.owner.mock.calls[0][0]).toMatch(/^【公式】/);
  expect(d.notify.owner.mock.calls[0][0]).toMatch(/全店/);
});

test('写真は最近使った店を避ける', async () => {
  const d = deps();
  await d.store.setToken(TOKEN);
  await d.store.savePost({ mediaId: 'old', text: 't', type: 'work', source: 'auto', postedAt: '2026-10-28T03:00:00.000Z', storeUrl: 'https://selfcafe.jp/shop/aichi/akatsuka/' });
  await runCafeTick(d);
  expect(d.site.pickPhoto).toHaveBeenCalledWith({ recentUrls: ['https://selfcafe.jp/shop/aichi/akatsuka/'] });
});

test('新店舗・キャンペーンの記事があれば、その回は記事の事実で店名入りの告知', async () => {
  const d = deps({ news: [NEWS_ITEM] });
  await d.store.setToken(TOKEN);
  await runCafeTick(d);
  const call = d.writer.writePost.mock.calls[0][0];
  expect(call.type).toBe('newstore');
  expect(call.facts).toMatch(/イオンタウン大垣/);
  expect(call.facts).toMatch(/10:30～22:00/);
  expect(call.facts).toMatch(/1 回目（全 2 回）/);
  expect(d.notify.owner.mock.calls[0][0]).toMatch(/セルフカフェイオンタウン大垣店/);
});

// 2026-10-29 社長「新店舗の情報は3日は続けて 文章は都度変更で」
test('新店の告知は 2 回まで: OPEN 前に 1 回・OPEN 当日以降に 1 回（2026-10-29 社長「3日は多いな 2回までにしよう 基本オープン前とオープン後もしくは当日」）', async () => {
  const store = memoryStore({ now: () => at('11:20'), prefix: 'threads_cafe_' });
  await store.setToken(TOKEN);
  const days = ['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']; // 大垣は 10/31 OPEN
  const types = [];
  for (const [i, day] of days.entries()) {
    const d = deps({ store, news: [NEWS_ITEM], now: at('11:20', day) });
    d.writer.writePost = jest.fn(async (o) => ({ ok: true, text: `告知文その${i + 1}。藤が丘`, type: o.type, attempts: 1, tag: 'セルフカフェ' }));
    d.threads.publishPost = jest.fn(async () => ({ ok: true, mediaId: `m${i}`, permalink: 'p' }));
    await runCafeTick(d);
    const call = d.writer.writePost.mock.calls[0][0];
    types.push(call.type);
    if (day === '2026-10-31') {
      expect(call.facts).toMatch(/2 回目（全 2 回）/);
      expect(call.facts).toMatch(/告知文その1/);
      expect(call.facts).toMatch(/今日オープン/);
      expect(call.recent).toContain('告知文その1。藤が丘');
    }
    const again = deps({ store, news: [NEWS_ITEM], now: at('18:45', day) });
    await runCafeTick(again);
    expect(again.writer.writePost.mock.calls[0][0].type).not.toBe('newstore');
  }
  expect(types).toEqual(['newstore', expect.not.stringMatching(/^newstore$/), 'newstore', expect.not.stringMatching(/^newstore$/)]);
});

test('OPEN 後に初めて見つけた新店（高畑など）は OPEN 後の 1 回だけ', async () => {
  const OLD = { url: 'https://selfcafe.jp/newstore/202609273245/', date: '2026-09-27', category: '新店舗情報', title: '名古屋市中川区に「セルフカフェ高畑店」10月5日(月)17:00OPEN' };
  const store = memoryStore({ now: () => at('11:20'), prefix: 'threads_cafe_' });
  await store.setToken(TOKEN);
  const types = [];
  for (const day of ['2026-10-30', '2026-10-31']) {
    const d = deps({ store, news: [OLD], now: at('11:20', day) });
    d.site.announcement = jest.fn(async (item) => ({ ...ANNOUNCE, item }));
    d.writer.writePost = jest.fn(async (o) => ({ ok: true, text: '高畑の告知', type: o.type, attempts: 1, tag: 'セルフカフェ' }));
    await runCafeTick(d);
    types.push(d.writer.writePost.mock.calls[0][0].type);
  }
  expect(types[0]).toBe('newstore');
  expect(types[1]).not.toBe('newstore');
});

test('告知は 1 日 2 本まで（別々の記事）。OPEN 当日の記事を先に出す', async () => {
  const B = { ...NEWS_ITEM, url: 'https://selfcafe.jp/newstore/2/' };
  const C = { ...NEWS_ITEM, url: 'https://selfcafe.jp/newstore/3/', title: '「セルフカフェC店」10月29日(水)OPEN' };
  const store = memoryStore({ now: () => at('11:20'), prefix: 'threads_cafe_' });
  await store.setToken(TOKEN);
  await store.setConfig('announced', { urls: { [C.url]: ['2026-10-28'] } });
  const urls = [];
  for (const hm of ['11:20', '18:45', '18:46']) {
    const d = deps({ store, news: [NEWS_ITEM, B, C], now: at(hm) });
    d.draw = () => ({ slots: ['11:17', '18:41', '18:42'] });
    d.site.announcement = jest.fn(async (item) => ({ ...ANNOUNCE, item }));
    await runCafeTick(d);
    if (d.site.announcement.mock.calls[0]) urls.push(d.site.announcement.mock.calls[0][0].url);
  }
  expect(urls).toEqual([C.url, NEWS_ITEM.url]);
});

test('告知の投稿に失敗したら告知済みにしない（次の回にもう一度）', async () => {
  const d = deps({ news: [NEWS_ITEM] });
  d.threads.publishPost = jest.fn(async () => ({ ok: false, stage: 'publish', error: 'x' }));
  await d.store.setToken(TOKEN);
  await runCafeTick(d);
  expect(await d.store.getConfig('announced')).toBeFalsy();
});

test('記事が読めなくても、ふだんの回として投稿は止めない', async () => {
  const d = deps({ news: [NEWS_ITEM] });
  d.site.pendingAnnouncements = jest.fn(async () => { throw new Error('timeout'); });
  await d.store.setToken(TOKEN);
  const r = await runCafeTick(d);
  expect(r.posted).toHaveLength(1);
});

test('dry は投稿せず店名と本文を返す', async () => {
  const d = deps({ mode: 'dry', now: at('09:00') });
  await d.store.setToken(TOKEN);
  const r = await runCafeTick(d);
  expect(r.preview).toMatchObject({ photoUrl: PHOTO.url });
  expect(d.threads.publishPost).not.toHaveBeenCalled();
});

test('CAFE_ENABLED=false なら止まる', async () => {
  const d = deps({ env: { CAFE_ENABLED: 'false' } });
  await d.store.setToken(TOKEN);
  expect(await runCafeTick(d)).toMatchObject({ disabled: true });
});

test('pickCafeType は直近 2 本の型を避け、店名の要る型（store・area・newstore・campaign）は選ばない', () => {
  for (let i = 0; i < 200; i++) expect(['study', 'work', 'store', 'area', 'newstore', 'campaign']).not.toContain(pickCafeType(['study', 'work']));
});

test('store の prefix で趣味用と公式の記録が混ざらない', async () => {
  const { fakeDb, createStore } = require('../src/store');
  const db = fakeDb();
  const hobby = createStore(db); const cafe = createStore(db, { prefix: 'threads_cafe_' });
  await hobby.setToken({ token: 'h', userId: 'u1' });
  expect(await cafe.getToken()).toBeNull();
  await cafe.setToken({ token: 'c', userId: 'u2' });
  expect((await hobby.getToken()).token).toBe('h');
  expect([...db._cols.keys()].sort()).toEqual(['threads_cafe_config', 'threads_config']);
});

test('鍵が無くても dry なら文を作って見せる（接続前の確認用）', async () => {
  const d = deps({ mode: 'dry', now: at('09:00') });
  const r = await runCafeTick(d);
  expect(r.preview.text).toBeTruthy();
});

describe('公式にも試験・暦・継続のコツ・名言（2026-10-29 社長「これセルフカフェの公式の方もね 偉人の名言もセルフはいれていこう」）', () => {
  const personaCafe = require('../src/personaCafe');
  const { SEARCH_TYPES } = require('../src/writer');
  test('型に countdown・koyomi・tips・quote があり、どれも検索で確かめる', () => {
    expect(personaCafe.TYPES).toEqual(expect.arrayContaining(['countdown', 'koyomi', 'tips', 'quote']));
    for (const t of ['countdown', 'koyomi', 'tips', 'quote']) {
      expect(personaCafe.TYPE_GUIDE[t]).toBeTruthy();
      expect(SEARCH_TYPES).toContain(t);
    }
    expect(personaCafe.SYSTEM).toMatch(/名言/);
  });
  test('pickCafeType で新しい型も出る', () => {
    const seen = new Set();
    for (let i = 0; i < 500; i++) seen.add(pickCafeType([]));
    for (const t of ['countdown', 'koyomi', 'tips', 'quote']) expect(seen).toContain(t);
  });
  test('名言は趣味用には入れない', () => {
    expect(require('../src/writer').TYPES).not.toContain('quote');
  });
});

test('noStoreCheck: ふだんの回の店名・駅名を止める（最寄り駅・主要駅などの一般語は通す）', () => {
  const { noStoreCheck } = require('../src/cafeTick');
  expect(noStoreCheck('セルフカフェ栄店は朝から').ok).toBe(false);
  expect(noStoreCheck('藤が丘駅から近い').ok).toBe(false);
  expect(noStoreCheck('「栄」駅から').ok).toBe(false);
  expect(noStoreCheck('最寄り駅の近くや主要駅、全国のセルフカフェで。無人店舗です').ok).toBe(true);
});

test('ふだんの回は writePost に店名の検査（check）を渡す。告知の回は店名の検査ではなく有料の設備の検査（2026-11-05）', async () => {
  const d = deps();
  await d.store.setToken(TOKEN);
  await runCafeTick(d);
  expect(typeof d.writer.writePost.mock.calls[0][0].check).toBe('function');
  const d2 = deps({ news: [NEWS_ITEM] });
  await d2.store.setToken(TOKEN);
  await runCafeTick(d2);
  expect(d2.writer.writePost.mock.calls[0][0].check('セルフカフェ栄店').ok).toBe(true);
});

// 2026-10-29 見本で同じ名言（孔子・老子）が続いた → 使った名言を覚えて二度と使わない
test('名言の回は、これまで使った名言を渡し、投稿できたら「」の名言と人を覚える', async () => {
  const d = deps({ now: at('09:00') }); // 枠の時刻ではない（手動の 1 本だけ）
  await d.store.setToken(TOKEN);
  await d.store.setConfig('quotes', { used: ['「千里の行も足下に始まる」（老子）'] });
  d.writer.writePost = jest.fn(async (o) => ({ ok: true, text: '「之を知る者は之を好む者に如かず」。孔子の『論語』の言葉です。…', type: o.type, attempts: 1, tag: '名言' }));
  const r = await runCafeTick({ ...d, forcePost: true, forceType: 'quote' });
  const call = d.writer.writePost.mock.calls[0][0];
  expect(call.facts).toMatch(/千里の行も足下に始まる/);
  expect(call.facts).toMatch(/使わない/);
  expect(r.errors).toEqual([]);
  expect((await d.store.getConfig('quotes')).used).toEqual(['「千里の行も足下に始まる」（老子）', '「之を知る者は之を好む者に如かず」。孔子の『論語』の言葉です']);
});

// 2026-10-29 社長「名言急に言い出すと変なので…」→ 2026-11-02「今日は名言編ですはちょっと変 今日の紹介したい名言、明日から頑張れる名言みたいな紹介文にして」
test('名言の回は 1 行目で「名言」を紹介する（「名言編」は使わない）', () => {
  const { quoteCheck } = require('../src/cafeTick');
  expect(quoteCheck('今日紹介したい名言です📝\n「小さいことを…」').ok).toBe(true);
  expect(quoteCheck('明日から頑張れる名言をひとつ\n「小さいことを…」').ok).toBe(true);
  expect(quoteCheck('「名言は人を動かす」。誰か\n解説').ok).toBe(false); // 1 行目から名言本文
  expect(quoteCheck('明日から一歩ずつ前に進めるような名言をひとつどうぞ👨‍👩‍👧\n「…」').ok).toBe(true); // 絵文字を長く数えない
  expect(quoteCheck('今日は名言編です📝\n「小さいことを…」').ok).toBe(false);
  expect(quoteCheck('WBC決勝の前、大谷翔平が仲間にかけた言葉\n「憧れるのをやめましょう」').ok).toBe(true); // 2026-11-19「名言」の字は無くてよい
  expect(quoteCheck('「小さいことを…」。イチロー選手の言葉です').ok).toBe(false);
  expect(quoteCheck('今日紹介したい名言です\nセルフカフェ栄店で').ok).toBe(false); // 店名の検査も続けて掛かる
});

describe('メディア掲載の紹介（2026-10-29 社長）', () => {
  const MEDIA_ITEM = { url: 'https://selfcafe.jp/media-information/202610213449/', date: '2026-10-21', category: 'メディア掲載', title: '【メディア情報】東洋経済オンラインに掲載されました。', tags: ['オンラインメディア'] };
  const MEDIA = { item: MEDIA_ITEM, text: '東洋経済オンラインにセルフカフェの取材記事が掲載されました。', shopUrl: null, storeName: null, photo: null, kind: 'media', linkUrl: 'https://toyokeizai.net/articles/-/961515' };
  test('型 media で書かせ、記事のリンクを link_attachment に。紹介は 1 回だけ（翌日は出さない）', async () => {
    const d = deps({ news: [MEDIA_ITEM] });
    await d.store.setToken(TOKEN);
    d.site.announcement = jest.fn(async () => MEDIA);
    d.writer.writePost = jest.fn(async () => ({ ok: true, text: '東洋経済オンラインで取材していただきました！', type: 'media', attempts: 1, tag: 'セルフカフェ' }));
    await runCafeTick({ ...d, forcePost: true });
    expect(d.writer.writePost.mock.calls[0][0].type).toBe('media');
    expect(d.writer.writePost.mock.calls[0][0].facts).toMatch(/東洋経済/);
    expect(d.threads.publishPost.mock.calls[0][0].linkAttachment).toBe('https://toyokeizai.net/articles/-/961515');
    const d2 = deps({ news: [MEDIA_ITEM], store: d.store, now: at('11:20', '2026-10-30') });
    d2.site.announcement = jest.fn(async () => MEDIA);
    await runCafeTick({ ...d2, forcePost: true });
    expect(d2.site.announcement).not.toHaveBeenCalled();
  });
});

test('型を指定した告知（type=media）は、その種類の記事だけから選ぶ（新店舗の記事が先にあっても）', async () => {
  const MEDIA_ITEM = { url: 'https://selfcafe.jp/media-information/202610213449/', date: '2026-10-21', category: 'メディア掲載', title: '【メディア情報】東洋経済オンラインに掲載されました。', tags: [] };
  const d = deps({ news: [NEWS_ITEM, MEDIA_ITEM], mode: 'dry' });
  await runCafeTick({ ...d, forceType: 'media' });
  expect(d.site.announcement).toHaveBeenCalledWith(MEDIA_ITEM, { multi: false });
});

test('CAFE_ANNOUNCE_EXTRA_URLS の記事を pendingAnnouncements の include に渡す（; 区切り）', async () => {
  const d = deps({ mode: 'dry', env: { CAFE_ANNOUNCE_EXTRA_URLS: 'https://selfcafe.jp/newstore/a/; https://selfcafe.jp/newstore/b/' } });
  await runCafeTick(d);
  expect(d.site.pendingAnnouncements).toHaveBeenCalledWith('2026-10-29', { include: ['https://selfcafe.jp/newstore/a/', 'https://selfcafe.jp/newstore/b/'] });
});

test('OPEN 日が過ぎた新店舗の告知は「すでにオープンしている」と伝える（予定の書き方にしない）', async () => {
  const OLD = { url: 'https://selfcafe.jp/newstore/202609273245/', date: '2026-09-27', category: '新店舗情報', title: '名古屋市中川区に「セルフカフェ高畑店」10月5日(月)17:00OPEN' };
  const d = deps({ news: [OLD] });
  d.site.announcement = jest.fn(async () => ({ ...ANNOUNCE, item: OLD }));
  await d.store.setToken(TOKEN);
  await runCafeTick(d);
  expect(d.writer.writePost.mock.calls[0][0].facts).toMatch(/すでにオープンしている/);
});

test('OPEN 済みの新店の告知は写真を複数（カルーセル）。OPEN 前は 1 枚（2026-10-29 社長「既にオープンしてる店舗だったら写真複数使うようにして」）', async () => {
  const OLD = { url: 'https://selfcafe.jp/newstore/202609273245/', date: '2026-09-27', category: '新店舗情報', title: '名古屋市中川区に「セルフカフェ高畑店」10月5日(月)17:00OPEN' };
  const P2 = { ...PHOTO, id: 'hp:y', url: 'https://selfcafe.jp/wp_control/wp-content/uploads/b.jpg' };
  const d = deps({ news: [OLD] });
  d.site.announcement = jest.fn(async (item, opts) => ({ ...ANNOUNCE, item, photo: PHOTO, ...(opts && opts.multi ? { photos: [PHOTO, P2] } : {}) }));
  await d.store.setToken(TOKEN);
  await runCafeTick({ ...d, forcePost: true });
  expect(d.site.announcement.mock.calls[0][1]).toEqual({ multi: true });
  expect(d.threads.publishPost.mock.calls[0][0].imageUrls).toEqual([PHOTO.url, P2.url]);
  const d2 = deps({ news: [NEWS_ITEM] }); // 大垣は 10/31 OPEN（今日 10/29）
  d2.site.announcement = jest.fn(async (item, opts) => ({ ...ANNOUNCE, item, photo: PHOTO, ...(opts && opts.multi ? { photos: [PHOTO, P2] } : {}) }));
  await d2.store.setToken(TOKEN);
  await runCafeTick({ ...d2, forcePost: true });
  expect(d2.site.announcement.mock.calls[0][1]).toEqual({ multi: false });
  expect(d2.threads.publishPost.mock.calls[0][0].imageUrl).toBe(PHOTO.url);
  expect(d2.threads.publishPost.mock.calls[0][0].imageUrls).toBeUndefined();
});

describe('公式の数字（2026-11-02 社長「セルフカフェの方インサイト見ることできる？」）', () => {
  test('毎朝 7:00〜7:09 の見回りでフォロワー数と投稿の数字を記録する（週次の分析は趣味用だけ）', async () => {
    const d = deps({ now: at('07:05') });
    await d.store.setToken(TOKEN);
    const growth = { daily: jest.fn(async () => ({ ok: true, followers: 12 })), weekly: jest.fn() };
    const r = await runCafeTick({ ...d, growth, draw: () => ({ slots: ['11:17'] }) });
    expect(growth.daily).toHaveBeenCalledWith(expect.objectContaining({ token: 'ctk' }));
    expect(growth.weekly).not.toHaveBeenCalled();
    expect(r.growth).toEqual({ daily: { ok: true, followers: 12 } });
  });

  test('7 時台の前半以外・dry では記録しない', async () => {
    for (const [hm, mode] of [['08:05', 'live'], ['07:05', 'dry']]) {
      const d = deps({ now: at(hm), mode });
      await d.store.setToken(TOKEN);
      const growth = { daily: jest.fn(async () => ({ ok: true })) };
      await runCafeTick({ ...d, growth, draw: () => ({ slots: ['11:17'] }) });
      expect(growth.daily).not.toHaveBeenCalled();
    }
  });

  test('記録に失敗しても投稿の見回りは止めない（errors に残す）', async () => {
    const d = deps({ now: at('07:05') });
    await d.store.setToken(TOKEN);
    const growth = { daily: jest.fn(async () => { throw new Error('boom'); }) };
    const r = await runCafeTick({ ...d, growth, draw: () => ({ slots: ['11:17'] }) });
    expect(r.errors.join()).toMatch(/数字の記録.*boom/);
  });
});

describe('毎日の見直しを投稿に効かせる（2026-11-02）', () => {
  test('数字の記録のあとに見直し（learning.daily）を走らせる。記録に失敗しても見直しは走る', async () => {
    const d = deps({ now: at('07:05') });
    await d.store.setToken(TOKEN);
    const learning = { daily: jest.fn(async () => ({ ok: true })), notesText: jest.fn(async () => ''), weightsFor: jest.fn(async () => null) };
    const growth = { daily: jest.fn(async () => { throw new Error('x'); }) };
    const r = await runCafeTick({ ...d, growth, learning, draw: () => ({ slots: ['11:17'] }) });
    expect(learning.daily).toHaveBeenCalled();
    expect(r.learning).toEqual({ ok: true });
  });

  test('Meta が写真を取りに来られない（sub=2207052）と、その写真を記録して別の写真で 1 回だけ出し直す（2026-11-09）', async () => {
    const d = deps({ now: at('11:20') });
    await d.store.setToken(TOKEN);
    d.site.setBadPhotos = jest.fn();
    const ERR = `写真 ${PHOTO.url}: An unknown error occurred（code=1 sub=2207052 メディアをダウンロードできませんでした。次のURIからメディアを取得できませんでした: ${PHOTO.url}。）`;
    d.threads.publishPost = jest.fn()
      .mockResolvedValueOnce({ ok: false, stage: 'container', error: ERR })
      .mockResolvedValueOnce({ ok: true, mediaId: 'cm2', permalink: 'https://www.threads.net/@selfcafe/post/2' });
    const r = await runCafeTick(d);
    expect(d.threads.publishPost).toHaveBeenCalledTimes(2);
    expect((await d.store.getConfig('badPhotos')).urls).toEqual([PHOTO.url]);
    expect(d.site.setBadPhotos).toHaveBeenLastCalledWith([PHOTO.url]);
    expect(r.posted).toHaveLength(1);
    expect(r.errors).toEqual([]);
  });

  test('写真と関係ない投稿失敗では出し直さない', async () => {
    const d = deps({ now: at('11:20') });
    await d.store.setToken(TOKEN);
    d.threads.publishPost = jest.fn(async () => ({ ok: false, stage: 'publish', error: 'code=24 sub=4279009' }));
    await runCafeTick(d);
    expect(d.threads.publishPost).toHaveBeenCalledTimes(1);
  });

  test('毎日枠（豆知識・名言）が書けなかったら、その枠は別の型で出す（2026-11-09 レビュー指摘）', async () => {
    const d = deps({ now: at('11:20') });
    await d.store.setToken(TOKEN);
    d.writer.writePost = jest.fn(async ({ type }) => (['trivia', 'quote'].includes(type) ? { ok: false, reason: '検索失敗', type } : { ok: true, text: 'ドリンク1杯でゆっくりどうぞ。', type, attempts: 1, tag: 'セルフカフェ' }));
    await runCafeTick({ ...d, learning: { daily: jest.fn(), notesText: jest.fn(async () => ''), weightsFor: jest.fn(async () => ({ howto: 5 })) } });
    const types = d.writer.writePost.mock.calls.map((c) => c[0].type);
    expect(['trivia', 'quote']).toContain(types[0]);
    expect(types[1]).toBe('howto');
  });

  test('メモは投稿を書くときの指示（facts）に入り、配分は型の選び方に使う', async () => {
    const d = deps({ now: at('11:20') });
    await d.store.setToken(TOKEN);
    // 今日の豆知識・名言は出し済み（毎日 1 本ずつの枠が先に来るため。2026-11-09）
    for (const [i, type] of ['trivia', 'quote'].entries()) await d.store.savePost({ mediaId: `today${i}`, text: `今日の${type}`, type, source: 'auto', postedAt: at(`0${8 + i}:00`).toISOString() });
    const learning = { daily: jest.fn(), notesText: jest.fn(async () => 'これまでの数字から分かった…\n- 1 行目に問いかけ'), weightsFor: jest.fn(async () => ({ howto: 5 })) };
    await runCafeTick({ ...d, learning });
    const call = d.writer.writePost.mock.calls[0][0];
    expect(call.facts).toMatch(/1 行目に問いかけ/);
    expect(call.type).toBe('howto');
  });

  test('pickCafeType: 配分があればそれで選ぶ（直近 2 本は避ける。全部避けたら配分のまま）', () => {
    const seen = new Set();
    for (let i = 0; i < 300; i++) seen.add(pickCafeType(['work'], Math.random, { work: 5, study: 1, quote: 0 }));
    expect([...seen]).toEqual(['study']);
    expect(pickCafeType(['work', 'study'], Math.random, { work: 5, study: 1 })).toMatch(/work|study/);
  });
});

describe('HP へ案内するときはリンクを付ける（2026-11-02 社長「HP案内するときはリンク付けてあげるとより丁寧 その店舗のページね」）', () => {
  test('新店の告知は最後にその店のページの URL を付ける', async () => {
    const d = deps({ now: at('11:20'), news: [NEWS_ITEM] });
    d.writer.writePost = jest.fn(async () => ({ ok: true, text: 'イオンタウン大垣店がオープンします！', type: 'newstore', attempts: 1, tag: '大垣カフェ' }));
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    const text = d.threads.publishPost.mock.calls[0][0].text;
    expect(text).toMatch(/イオンタウン大垣店がオープンします！\n+.*https:\/\/selfcafe\.jp\/shop\/gifu\/aeontown-ogaki\/$/);
  });

  test('ふだんの回は「公式サイト」などで案内したときだけ。サブスクの話ならサブスクのページ、写真の店のページは付けない', async () => {
    // 2026-11-02 社長「サブスクの時はサブスクのページ 使い方の時は使い方ページ 全体の案内の場合はTOPページ」
    for (const [text, url] of [['詳しくは公式サイトのサブスクのページで！', 'https://selfcafe.jp/membership/'], ['気になる方は公式サイトをのぞいてみてください', 'https://selfcafe.jp/'], ['入り方は公式サイトの使い方のページにまとめています', 'https://selfcafe.jp/usage/'], ['今日も集中できました', null]]) {
      const d = deps({ now: at('11:20') });
      d.writer.writePost = jest.fn(async () => ({ ok: true, text, type: 'work', attempts: 1, tag: 'テレワーク' }));
      await d.store.setToken(TOKEN);
      await runCafeTick(d);
      const sent = d.threads.publishPost.mock.calls[0][0].text;
      if (url) expect(sent).toMatch(new RegExp(`\n.*${url.replace(/[./]/g, '\$&')}$`));
      else expect(sent).toBe(text);
      expect(sent).not.toMatch(/fujigaoka/);
    }
  });

  test('付けると 500 字を超えるなら付けない', async () => {
    const long = `${'あ'.repeat(490)}公式サイトで`;
    const d = deps({ now: at('11:20') });
    d.writer.writePost = jest.fn(async () => ({ ok: true, text: long, type: 'work', attempts: 1 }));
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    expect(d.threads.publishPost.mock.calls[0][0].text).toBe(long);
  });
});

describe('既存店の紹介（2026-11-02 社長「新店舗終わったら既存店も順次やろうかね そこそこ伸びそう」）', () => {
  const SHOP = { url: 'https://selfcafe.jp/shop/aichi/fujigaoka/', storeName: 'セルフカフェ 藤が丘店', facts: { name: 'セルフカフェ 藤が丘店', area: '名古屋市名東区', station: '藤が丘駅', hours: '7:00〜23:00', holiday: 'なし', seats: '30席', paid: { 個室ブース: true, 会議室: false, 会員専用エリア: false, コピー機: true } }, photo: PHOTO, photos: [PHOTO, { ...PHOTO, id: 'hp:y', url: 'https://selfcafe.jp/wp_control/wp-content/uploads/b.jpg' }], cycleDone: false };
  const mkShop = (over = {}) => {
    const d = deps({ now: at(over.hm || '11:20', over.date || '2026-11-08'), news: over.news || [] });
    d.site.nextShop = jest.fn(async () => SHOP);
    if (over.hm) d.draw = () => ({ slots: ['18:41'] }); // 夕方の枠だけ（朝の枠が「出し遅れ」で残らないように）
    d.writer.writePost = jest.fn(async ({ type }) => ({ ok: true, text: type === 'shop' ? '藤が丘駅から歩いてすぐの藤が丘店です' : '集中できます', type, attempts: 1, tag: type === 'shop' ? '名東区カフェ' : 'テレワーク' }));
    return d;
  };

  test('11/8 から、告知の無い日に 1 日 1 店: 店の事実・店名入り・写真複数・最後に店舗ページのリンク', async () => {
    const d = mkShop();
    await d.store.setToken(TOKEN);
    const r = await runCafeTick(d);
    const call = d.writer.writePost.mock.calls[0][0];
    expect(call.type).toBe('shop');
    expect(call.facts).toMatch(/藤が丘店/);
    expect(call.facts).not.toMatch(/個室ブース あり/); // 有料の設備は渡さない（2026-11-05）
    expect(call.check('藤が丘駅から歩いてすぐの藤が丘店').ok).toBe(true); // 店名・駅名は止めない
    const sent = d.threads.publishPost.mock.calls[0][0];
    expect(sent.imageUrls).toHaveLength(2);
    expect(sent.text).toMatch(/\n▶ 店舗ページ https:\/\/selfcafe\.jp\/shop\/aichi\/fujigaoka\/$/);
    expect(r.posted[0]).toMatchObject({ type: 'shop', store: 'セルフカフェ 藤が丘店' });
    expect(((await d.store.getConfig('shopIntro')) || {}).done).toEqual({ [SHOP.url]: '2026-11-08' });
  });

  test('nextShop に今日の日付を渡す（開店前の店を外すため）', async () => {
    const d = mkShop();
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    expect(d.site.nextShop.mock.calls[0][0]).toMatchObject({ today: '2026-11-08' });
  });

  test('1 日 2 店（CAFE_SHOP_PER_DAY=2 のとき）: 2 店目は 16:00 より前ならふだんの回、16:00 以降なら既存店', async () => {
    const OTHER = 'https://selfcafe.jp/shop/aichi/other/';
    const d = mkShop();
    d.env.CAFE_SHOP_PER_DAY = '2';
    await d.store.setToken(TOKEN);
    await d.store.setConfig('shopIntro', { done: { [OTHER]: '2026-11-08' }, day: { date: '2026-11-08', n: 1 } });
    await runCafeTick(d);
    expect(d.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
    const e = mkShop({ hm: '18:50' });
    e.env.CAFE_SHOP_PER_DAY = '2';
    await e.store.setToken(TOKEN);
    await e.store.setConfig('shopIntro', { done: { [OTHER]: '2026-11-08' }, day: { date: '2026-11-08', n: 1 } });
    await runCafeTick(e);
    expect(e.writer.writePost.mock.calls[0][0].type).toBe('shop');
    expect((await e.store.getConfig('shopIntro')).day).toEqual({ date: '2026-11-08', n: 2, lastAt: '18:50' });
  });

  test('2 店目は 1 店目から 3 時間あける。時刻の書式違いは 16:00 に戻す', async () => {
    const d = mkShop({ hm: '18:50' });
    await d.store.setToken(TOKEN);
    await d.store.setConfig('shopIntro', { done: { a: '2026-11-08' }, day: { date: '2026-11-08', n: 1, lastAt: '16:20' } });
    await runCafeTick(d);
    expect(d.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
    const e = mkShop({ hm: '18:50' });
    e.env.CAFE_SHOP_SECOND_FROM = '9:00';
    e.env.CAFE_SHOP_PER_DAY = '2';
    await e.store.setToken(TOKEN);
    await e.store.setConfig('shopIntro', { done: { a: '2026-11-08' } });
    await runCafeTick(e);
    expect(e.writer.writePost.mock.calls[0][0].type).toBe('shop');
  });

  test('3 店目は出さない（CAFE_SHOP_PER_DAY=1 なら 2 店目も出さない）', async () => {
    const d = mkShop({ hm: '18:50' });
    await d.store.setToken(TOKEN);
    await d.store.setConfig('shopIntro', { done: { a: '2026-11-08', b: '2026-11-08' }, day: { date: '2026-11-08', n: 2 } });
    await runCafeTick(d);
    expect(d.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
    const e = mkShop({ hm: '18:50' });
    e.env.CAFE_SHOP_PER_DAY = '1';
    await e.store.setToken(TOKEN);
    await e.store.setConfig('shopIntro', { done: { a: '2026-11-08' } }); // 以前の記録（day なし）も数える
    await runCafeTick(e);
    expect(e.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
  });

  test('一周のリセットが 1 店目で起きても、その日の 2 店目は数えたまま', async () => {
    const d = mkShop({ hm: '18:50' });
    d.env.CAFE_SHOP_PER_DAY = '2';
    d.site.nextShop = jest.fn(async () => ({ ...SHOP, cycleDone: true }));
    await d.store.setToken(TOKEN);
    await d.store.setConfig('shopIntro', { done: { a: '2026-11-08' }, day: { date: '2026-11-08', n: 1 } });
    await runCafeTick(d);
    expect((await d.store.getConfig('shopIntro'))).toEqual({ done: { [SHOP.url]: '2026-11-08' }, day: { date: '2026-11-08', n: 2, lastAt: '18:50' } });
  });

  // 2026-11-19 社長「店舗と文がいつも同じ感じで変」: 既定は 1 日 1 店・前の紹介から 3 日あける（週 2 本ほど）
  test('既定は 1 日 1 店。前の紹介から 3 日たっていなければ出さない（CAFE_SHOP_GAP_DAYS で変えられる）', async () => {
    const d = mkShop({ hm: '18:50' });
    await d.store.setToken(TOKEN);
    await d.store.setConfig('shopIntro', { done: { a: '2026-11-08' }, day: { date: '2026-11-08', n: 1 } });
    await runCafeTick(d);
    expect(d.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
    const e = mkShop();
    await e.store.setToken(TOKEN);
    await e.store.setConfig('shopIntro', { done: { a: '2026-11-06' }, day: { date: '2026-11-06', n: 1 } });
    await runCafeTick(e);
    expect(e.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
    const f = mkShop();
    await f.store.setToken(TOKEN);
    await f.store.setConfig('shopIntro', { done: { a: '2026-11-05' }, day: { date: '2026-11-05', n: 1 } });
    await runCafeTick(f);
    expect(f.writer.writePost.mock.calls[0][0].type).toBe('shop');
    const g = mkShop();
    g.env.CAFE_SHOP_GAP_DAYS = '1';
    await g.store.setToken(TOKEN);
    await g.store.setConfig('shopIntro', { done: { a: '2026-11-07' }, day: { date: '2026-11-07', n: 1 } });
    await runCafeTick(g);
    expect(g.writer.writePost.mock.calls[0][0].type).toBe('shop');
  });

  test('11/7 以前は出さない（CAFE_SHOP_INTRO_FROM で変えられる）。CAFE_SHOP_INTRO=false で止まる', async () => {
    const d = mkShop({ date: '2026-11-07' });
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    expect(d.site.nextShop).not.toHaveBeenCalled();
    const e = mkShop();
    e.env.CAFE_SHOP_INTRO = 'false';
    await e.store.setToken(TOKEN);
    await runCafeTick(e);
    expect(e.site.nextShop).not.toHaveBeenCalled();
  });

  test('その日に新店などの告知があれば既存店は出さない（告知が優先）', async () => {
    const d = mkShop({ news: [NEWS_ITEM] });
    await d.store.setToken(TOKEN);
    await d.store.setConfig('announced', { urls: { 'https://selfcafe.jp/newstore/other/': { days: ['2026-11-08'], texts: [] } } });
    d.site.pendingAnnouncements = jest.fn(async () => []);
    await runCafeTick(d);
    expect(d.site.nextShop).not.toHaveBeenCalled();
  });

  test('優先リスト（shopIntro.priority）は開始日前・告知の日でも出し、出したらリストから外す。紹介済みの記録はリセットしない', async () => {
    const d = mkShop({ date: '2026-11-05' });
    d.site.nextShop = jest.fn(async () => ({ ...SHOP, priority: true }));
    await d.store.setToken(TOKEN);
    await d.store.setConfig('announced', { urls: { 'https://selfcafe.jp/newstore/other/': { days: ['2026-11-05'], texts: [] } } });
    d.site.pendingAnnouncements = jest.fn(async () => []);
    await d.store.setConfig('shopIntro', { done: { x: '2026-11-01' }, priority: [SHOP.url, 'https://selfcafe.jp/shop/aichi/marunouchi/'] });
    await runCafeTick(d);
    expect(d.site.nextShop.mock.calls[0][0].priority).toEqual([SHOP.url, 'https://selfcafe.jp/shop/aichi/marunouchi/']);
    expect(d.writer.writePost.mock.calls[0][0].type).toBe('shop');
    const c = await d.store.getConfig('shopIntro');
    expect(c.priority).toEqual(['https://selfcafe.jp/shop/aichi/marunouchi/']);
    expect(c.done).toEqual({ x: '2026-11-01', [SHOP.url]: '2026-11-05' });
  });

  test('一周したら記録をリセットして 2 周目へ', async () => {
    const d = mkShop();
    d.site.nextShop = jest.fn(async () => ({ ...SHOP, cycleDone: true }));
    await d.store.setToken(TOKEN);
    await d.store.setConfig('shopIntro', { done: { a: '2026-10-01', [SHOP.url]: '2026-10-02' } });
    await runCafeTick(d);
    expect((await d.store.getConfig('shopIntro')).done).toEqual({ [SHOP.url]: '2026-11-08' });
  });

  test('店の情報が取れなければふだんの回で出す（止めない）', async () => {
    const d = mkShop();
    d.site.nextShop = jest.fn(async () => { throw new Error('down'); });
    await d.store.setToken(TOKEN);
    const r = await runCafeTick(d);
    expect(r.posted).toHaveLength(1);
    expect(d.writer.writePost.mock.calls[0][0].type).not.toBe('shop');
  });
});

describe('使い方・設備の回（2026-11-04 社長「全店の投稿がこんな席に座って…みたいな形ばっかり 使い方とか設備の説明とかの投稿もたまにはいれてね」）', () => {
  const persona = require('../src/personaCafe');
  test('型に facility（設備の説明）がある。howto と facility は場面・写真の席から書き出さない指示', () => {
    expect(persona.TYPES).toContain('facility');
    expect(persona.TYPE_GUIDE.facility).toMatch(/Wi-Fi/);
    for (const t of ['howto', 'facility']) expect(persona.TYPE_GUIDE[t]).toMatch(/書き出さない/);
  });
  test('直近 4 本に howto・facility が無ければ、配分に関係なく次はどちらか。久しく出ていない方を選ぶ', () => {
    const W = { work: 5, howto: 0, facility: 0 };
    expect(pickCafeType(['work', 'season', 'shop', 'study'], () => 0.5, W)).toBe('facility'); // どちらも無い→ facility（直近 10 本にも無い）
    expect(pickCafeType(['work', 'season', 'shop', 'study', 'facility'], () => 0.5, W)).toBe('howto'); // 5 本前に facility → howto
    expect(pickCafeType(['work', 'howto', 'shop', 'study'], () => 0.5, W)).toBe('work'); // 直近 4 本にあれば配分どおり
  });
  test('使い方・設備の回には使い方のページのリンクが付く', async () => {
    const d = deps({ now: at('11:20') });
    d.writer.writePost = jest.fn(async () => ({ ok: true, text: 'Wi-Fiと電源はどの席でも使えます。', type: 'facility', attempts: 1 }));
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    expect(d.threads.publishPost.mock.calls[0][0].text).toMatch(/\n▶ 使い方はこちら https:\/\/selfcafe\.jp\/usage\/$/);
  });
});

describe('告知・既存店の紹介で個室・会議室など有料の設備を案内しない（2026-11-05 社長「鶴見のOPEN案内 そこで個室の案内はありえないわ」）', () => {
  test('paidCheck: 個室・会議室・会員専用エリア・コピー機・ブースを止める。ふつうの文は通す', () => {
    const { paidCheck } = require('../src/cafeTick');
    expect(paidCheck('2名用の個室が2室あります').ok).toBe(false);
    expect(paidCheck('会議室も使えます').ok).toBe(false);
    expect(paidCheck('会員専用エリアがあります').ok).toBe(false);
    expect(paidCheck('コピー機もあります').ok).toBe(false);
    expect(paidCheck('Web会議用のブースも').ok).toBe(false);
    expect(paidCheck('Wi-Fi・電源完備、24時間営業です。オンライン会議もどうぞ').ok).toBe(true);
  });

  test('新店の告知は writePost に paidCheck を渡し、事実に「有料の設備は書かない」と添える', async () => {
    const d = deps({ news: [NEWS_ITEM] });
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    const call = d.writer.writePost.mock.calls[0][0];
    expect(call.check('個室があります').ok).toBe(false);
    expect(call.check('Wi-Fi・電源完備です').ok).toBe(true);
    expect(call.facts).toMatch(/個室.*書かない/);
  });

  test('キャンペーンの告知には掛けない（会員向けの記事などを止めない）', async () => {
    const CAMP = { url: 'https://selfcafe.jp/campaign/1/', date: '2026-10-25', category: 'キャンペーン', title: 'サブスク会員専用キャンペーン 11月30日まで' };
    const d = deps({ news: [CAMP] });
    d.site.announcement = jest.fn(async () => ({ ...ANNOUNCE, item: CAMP, kind: 'campaign' }));
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    const call = d.writer.writePost.mock.calls[0][0];
    expect(call.type).toBe('campaign');
    // 有料設備の検査は掛けない（問いかけ締めの検査だけ。2026-11-09）
    expect(call.check('サブスク会員専用キャンペーンです。詳しくは公式サイトで。')).toEqual({ ok: true });
    expect(call.check('会員専用エリアもどうですか？').ok).toBe(false);
  });

  test('既存店の紹介も同じ検査を渡し、店の事実に有料サービスの行を入れない', async () => {
    const SHOP = { url: 'https://selfcafe.jp/shop/aichi/fujigaoka/', storeName: 'セルフカフェ 藤が丘店', facts: { name: 'セルフカフェ 藤が丘店', area: '名古屋市名東区', station: '藤が丘駅', hours: '7:00〜23:00', holiday: 'なし', seats: '30席', paid: { 個室ブース: true, 会議室: false, 会員専用エリア: false, コピー機: true } }, photo: PHOTO, cycleDone: false };
    const d = deps({ now: at('11:20', '2026-11-08') });
    d.site.nextShop = jest.fn(async () => SHOP);
    d.writer.writePost = jest.fn(async ({ type }) => ({ ok: true, text: '藤が丘店です', type, attempts: 1, tag: '名東区カフェ' }));
    await d.store.setToken(TOKEN);
    await runCafeTick(d);
    const call = d.writer.writePost.mock.calls[0][0];
    expect(call.type).toBe('shop');
    expect(call.check('個室ブースあり').ok).toBe(false);
    expect(call.facts).not.toMatch(/個室ブース あり/);
  });
});

test('HP が読めない（時間切れ）ときは写真なしで出す（2026-12-21 社長。12/20〜 生成エラーが続いた）', async () => {
  const d = deps();
  d.site.pickPhoto = jest.fn(async () => { throw new Error('timeout of 20000ms exceeded'); });
  d.site.pendingAnnouncements = jest.fn(async () => { throw new Error('timeout of 20000ms exceeded'); });
  await d.store.setToken(TOKEN);
  const r = await runCafeTick(d);
  expect(r.posted).toEqual([expect.objectContaining({ mediaId: 'cm1' })]);
  expect(d.writer.writePost.mock.calls[0][0].photo).toBeNull();
  const arg = d.threads.publishPost.mock.calls[0][0];
  expect(arg.imageUrl).toBeUndefined();
  expect(arg.imageUrls).toBeUndefined();
  expect(d.notify.owner.mock.calls.some((c) => /出せませんでした/.test(c[0]))).toBe(false);
});

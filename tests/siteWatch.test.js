const { runSiteWatch } = require('../src/siteWatch');
const { memoryStore } = require('../src/store');

const http = (ok) => ({ get: jest.fn(async (url) => {
  if (url.includes('ipify')) return { data: '34.1.2.3' };
  if (!ok) { const e = new Error('timeout of 15000ms exceeded'); e.code = 'ECONNABORTED'; throw e; }
  return { status: 200, data: 'User-agent: *' };
}) });

test('初回は今の状態を1通、変わらなければ黙る、戻ったら1通（接続元の IP 付き）', async () => {
  const store = memoryStore({ prefix: 't_' });
  const notify = { owner: jest.fn(async () => ({ ok: true })) };
  let t = Date.parse('2026-12-21T05:00:00Z');
  const now = () => new Date(t);
  let r = await runSiteWatch({ store, notify, http: http(false), now });
  expect(r.state.status).toBe('down');
  expect(notify.owner).toHaveBeenCalledTimes(1);
  expect(notify.owner.mock.calls[0][0]).toMatch(/つながりません.*34\.1\.2\.3/);
  t += 10 * 60 * 1000;
  r = await runSiteWatch({ store, notify, http: http(false), now });
  expect(r.checked).toBe(false); // 30 分たっていない
  t += 30 * 60 * 1000;
  r = await runSiteWatch({ store, notify, http: http(false), now });
  expect(r.checked).toBe(true);
  expect(notify.owner).toHaveBeenCalledTimes(1);
  t += 30 * 60 * 1000;
  r = await runSiteWatch({ store, notify, http: http(true), now });
  expect(r.state.status).toBe('up');
  expect(notify.owner).toHaveBeenCalledTimes(2);
  expect(notify.owner.mock.calls[1][0]).toMatch(/またつながりました.*止まっていたのは 12\/21 14:00 から/);
  expect(r.state.log).toHaveLength(3);
});

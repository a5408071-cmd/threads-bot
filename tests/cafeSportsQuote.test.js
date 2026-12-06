// 2026-12-06 社長「名言野球多くない？後スポーツ」
const { sportsQuoteCheck, isSportsQuote } = require('../src/cafeTick');

const baseball = { type: 'quote', text: '日米通算4367安打のイチローが、引退会見で語ったこと\n「少しずつの積み重ねでしか…」' };
const edison = { type: 'quote', text: '電球を発明するまで失敗を重ねた人のひと言\n「私は失敗したことがない」' };

test('スポーツの名言を見分ける', () => {
  expect(isSportsQuote(baseball.text)).toBe(true);
  expect(isSportsQuote(edison.text)).toBe(false);
});

test('直近の名言にスポーツがあれば、スポーツの名言は書き直し', () => {
  const check = sportsQuoteCheck([{ type: 'work', text: 'x' }, baseball]);
  expect(check(baseball.text).ok).toBe(false);
  expect(check(edison.text).ok).toBe(true);
});

test('直近の名言にスポーツが無ければ通す', () => {
  expect(sportsQuoteCheck([edison, edison, edison, baseball])(baseball.text).ok).toBe(true);
});

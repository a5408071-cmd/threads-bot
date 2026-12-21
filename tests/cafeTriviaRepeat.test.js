// 豆知識の使い回し止め（2026-12-21 社長「これ前も言ってたよ」）。文は本番で実際に出たもの
const { triviaRepeatCheck, triviaSimilarity } = require('../src/cafeTick');

const outlet1209 = '壁のコンセントは、左の穴のほうが少しだけ長くできています。\n一般的な家庭用では、左が約9mm、右が約7mmです。右の短い穴は電気を届ける「電圧側」、左の長い穴は地面につながる「接地側」です。';
const outlet1221 = 'コンセントの2つの穴は、左のほうが少し長くできています。\n一般的な家庭用では左が約9mm、右が約7mmで、左は大地につながる「接地側」、右は約100Vがかかる「電圧側」と役目が分かれています。';
const turf1213 = '人工芝の「アストロターフ」は、球場の名前から生まれた呼び名です。\n1966年、アメリカの屋内球場アストロドームに敷かれたのが始まりです。';
const turf1217 = '人工芝の代名詞「アストロターフ」は、球場の名前から来ています。\n1966年、屋内球場アストロドームで天然芝が枯れ、代わりに敷かれました。';
const wifi1210 = '「Wi-Fi」という名前には、じつは意味がありません。\nブランド会社が考えた呼びやすい名前で、何かの略ではないそうです。';
const wifi1218 = '「Wi-Fi」は、じつは何の略でもありません。\nHi-Fiに似せてブランド会社が付けた名前です。';
const coffeeAfter = 'コーヒーは、勉強の「前」より「あと」が効くかもしれません。\n2014年、米ジョンズ・ホプキンス大学の研究で、絵を覚えた直後にカフェイン200mgの錠剤を飲んだ人は、偽薬の人より翌日、よく似た絵との見分けが正確だったそうです。';
const stairs = '眠気覚ましには、コーヒーより階段のほうが効くかもしれません。\n2017年に米ジョージア大学が発表した研究では、寝不足ぎみの大学生が階段を10分ふつうのペースで上り下りすると、炭酸飲料1缶ほどのカフェイン（50mg）をとるより元気が出たと感じやすかったそうです。';

test('言い回しを変えた同じ豆知識は書き直しになる', () => {
  expect(triviaRepeatCheck([outlet1209])(outlet1221).ok).toBe(false);
  expect(triviaRepeatCheck([turf1213])(turf1217).ok).toBe(false);
  expect(triviaRepeatCheck([wifi1210])(wifi1218).ok).toBe(false);
});

test('同じ「コーヒー」でも別の話は通す', () => {
  expect(triviaSimilarity(coffeeAfter, stairs)).toBeLessThan(0.45);
  expect(triviaRepeatCheck([coffeeAfter, turf1213, wifi1210])(stairs).ok).toBe(true);
});

test('書き直しの理由に前の豆知識の書き出しが入る', () => {
  const r = triviaRepeatCheck([outlet1209])(outlet1221);
  expect(r.reason).toMatch(/コンセント/);
});

test('過去が無ければ通す', () => {
  expect(triviaRepeatCheck([])(outlet1221).ok).toBe(true);
  expect(triviaRepeatCheck(undefined)(outlet1221).ok).toBe(true);
});

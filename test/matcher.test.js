const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRules, findMatchingRule } = require('../src/matcher.js');

test('空行と # のコメント行は無視される', () => {
  const { rules, errors } = parseRules('\n# コメント\n  \n産経新聞\n');
  assert.equal(rules.length, 1);
  assert.equal(rules[0].raw, '産経新聞');
  assert.deepEqual(errors, []);
});

test('部分一致は大文字小文字を区別する', () => {
  const { rules } = parseRules('abc');
  assert.ok(findMatchingRule(rules, ['abcニュース']));
  assert.equal(findMatchingRule(rules, ['ABCニュース']), null);
  assert.equal(findMatchingRule(rules, ['別のニュース']), null);
});

test('re: で始まる行は正規表現として扱う', () => {
  const { rules } = parseRules('re:^PR[：:]');
  assert.ok(findMatchingRule(rules, ['PR：新商品発表']));
  assert.equal(findMatchingRule(rules, ['新商品PR']), null);
});

test('正規表現も大文字小文字を区別し、(?i:…) で区別しなくできる', () => {
  assert.equal(findMatchingRule(parseRules('re:takeshi').rules, ['TAKESHI 出演']), null);
  assert.ok(findMatchingRule(parseRules('re:(?i:takeshi)').rules, ['TAKESHI 出演']));
});

test('src: と re: の書き方は大文字小文字を問わない', () => {
  const { rules, errors } = parseRules('SRC:RE:新聞$');
  assert.deepEqual(errors, []);
  assert.equal(rules[0].target, 'source');
  assert.equal(rules[0].kind, 'regex');
});

test('不正な正規表現はエラーとして報告され、ルールには入らない', () => {
  const { rules, errors } = parseRules('re:(未閉じ\n山田');
  assert.equal(rules.length, 1);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].line, 1);
});

test('空の正規表現はエラー', () => {
  const { errors } = parseRules('re:   ');
  assert.equal(errors.length, 1);
});

test('長すぎる正規表現はエラー', () => {
  const { rules, errors } = parseRules('re:' + 'a'.repeat(201));
  assert.equal(rules.length, 0);
  assert.equal(errors.length, 1);
});

test('照合対象のどれか一つに一致すればヒットする（メディア名）', () => {
  const { rules } = parseRules('スポーツ報知');
  const hit = findMatchingRule(rules, ['無関係なタイトル', 'スポーツ報知']);
  assert.equal(hit.raw, 'スポーツ報知');
});

test('src: で始まる行は媒体名だけに一致し、タイトルには一致しない', () => {
  const { rules } = parseRules('src:産経新聞');
  assert.equal(findMatchingRule(rules, ['産経新聞の記事'], '産経新聞'), rules[0]);
  assert.equal(findMatchingRule(rules, ['産経新聞の記事'], '共同通信'), null);
  assert.equal(findMatchingRule(rules, ['産経新聞の記事']), null);
});

test('src:re: は媒体名に対する正規表現になる', () => {
  const { rules, errors } = parseRules('src:re:新聞$');
  assert.deepEqual(errors, []);
  assert.ok(findMatchingRule(rules, [], '読売新聞'));
  assert.equal(findMatchingRule(rules, [], '時事通信'), null);
});

test('src: の後が空ならエラーになる', () => {
  const { rules, errors } = parseRules('src:  ');
  assert.equal(rules.length, 0);
  assert.equal(errors.length, 1);
});

test('通常のルールは媒体名にも一致する（従来どおり）', () => {
  const { rules } = parseRules('時事通信');
  assert.ok(findMatchingRule(rules, ['無関係'], '時事通信'));
});

test('照合対象が空でもエラーにならない', () => {
  const { rules } = parseRules('abc');
  assert.equal(findMatchingRule(rules, ['', '']), null);
});

test('ルールが無ければ何も一致しない', () => {
  const { rules } = parseRules('');
  assert.equal(findMatchingRule(rules, ['何でも']), null);
});

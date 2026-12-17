const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/matcher.js'); // globalThis.YnewsMatcher を用意する
const { listRules, findRedundant, addRuleLine, removeRuleLine, exportFileName } = require('../src/rules-edit.js');

test('exportFileName は yyyymmdd-HHmm.txt の形式になる（ゼロ埋め）', () => {
  assert.equal(exportFileName(new Date(2026, 11, 4, 9, 5)), '20261204-0905.txt');
  assert.equal(exportFileName(new Date(2026, 0, 31, 23, 59)), '20260131-2359.txt');
});

test('listRules は空行とコメント行を除き、元の行番号を保つ', () => {
  const items = listRules('# メモ\n\n産経新聞\nre:^PR\n');
  assert.deepEqual(items, [
    { index: 2, raw: '産経新聞' },
    { index: 3, raw: 're:^PR' },
  ]);
});

test('addRuleLine は空のテキストに 1 行目を書く', () => {
  const r = addRuleLine('', '山田太郎');
  assert.equal(r.added, true);
  assert.equal(r.text, '山田太郎\n');
});

test('addRuleLine は既存の先頭に追加する', () => {
  const r = addRuleLine('産経新聞\n\n', '山田太郎');
  assert.equal(r.text, '山田太郎\n産経新聞\n');
  assert.equal(addRuleLine('A\nB', 'C').text, 'C\nA\nB\n');
});

test('addRuleLine は前後の空白を除く', () => {
  const r = addRuleLine('', '  山田太郎  ');
  assert.equal(r.text, '山田太郎\n');
});

test('addRuleLine は登録済みの語を重複として拒否する', () => {
  const r = addRuleLine('山田太郎\n', '山田太郎');
  assert.equal(r.added, false);
  assert.equal(r.reason, '登録済みです');
  assert.equal(r.text, '山田太郎\n');
});

test('addRuleLine は不正な正規表現を拒否し、テキストは変えない', () => {
  const r = addRuleLine('山田\n', 're:(未閉じ');
  assert.equal(r.added, false);
  assert.match(r.reason, /正規表現/);
  assert.equal(r.text, '山田\n');
});

test('addRuleLine は空・長すぎ・# 始まり・改行を拒否する', () => {
  assert.equal(addRuleLine('', '   ').added, false);
  assert.equal(addRuleLine('', 'a'.repeat(201)).added, false);
  assert.equal(addRuleLine('', '#メモ').added, false);
  assert.equal(addRuleLine('', 'a\nb').added, false);
});

test('removeRuleLine は指定行だけを削除する', () => {
  assert.equal(removeRuleLine('A\nB\nC\n', 1), 'A\nC\n');
});

test('removeRuleLine は範囲外の行番号では何もしない', () => {
  assert.equal(removeRuleLine('A\n', 5), 'A\n');
  assert.equal(removeRuleLine('A\n', -1), 'A\n');
});

test('addRuleLine は src: / re: の書き方だけが違う語を重複として拒否する', () => {
  const r = addRuleLine('src:産経新聞\n', 'SRC: 産経新聞');
  assert.equal(r.added, false);
  assert.equal(r.reason, '登録済みです（「src:産経新聞」）');
  assert.equal(addRuleLine('re:^PR\n', 'RE:^PR').added, false);
});

test('addRuleLine は大文字小文字が違う語を別の語として追加する', () => {
  assert.equal(addRuleLine('ABC\n', 'abc').added, true);
  assert.equal(addRuleLine('abc\n', 'ABC').added, true);
  assert.equal(addRuleLine('abc\n', 'ABC 新作').added, true); // abc は ABC 新作を覆わない
  assert.equal(addRuleLine('ABC\n', 'ABC 新作').added, false);
});

test('addRuleLine は登録済みの語を含むだけの語を拒否する', () => {
  const r = addRuleLine('のん\n', 'のん 新作');
  assert.equal(r.added, false);
  assert.equal(r.reason, '「のん」が登録済みのため、追加しても変わりません');
  assert.equal(addRuleLine('のん\n', 'src:のん').added, false);
});

test('addRuleLine は意味の違う語は追加する', () => {
  assert.equal(addRuleLine('src:のん\n', 'のん').added, true); // 通常の語はタイトルにも効く
  assert.equal(addRuleLine('src:のん\n', 'src:のん 事務所').added, false);
  assert.equal(addRuleLine('のん 新作\n', 'のん').added, true); // 短い語は広く効く
  assert.equal(addRuleLine('re:のん\n', 'のん').added, true); // 正規表現どうしの包含は見ない
  assert.equal(addRuleLine('re:^のん\\s\n', 're:^のん\\S').added, true);
});

test('findRedundant は重複行と、ほかの語に含まれる行を行番号つきで返す', () => {
  const text = '# メモ\nのん\n山田\nのん 新作\nABC\n山田\nre:x\nRE:x\nabc\n';
  assert.deepEqual(findRedundant(text), [
    { index: 3, raw: 'のん 新作', kind: 'covered', otherIndex: 1, otherRaw: 'のん' },
    { index: 5, raw: '山田', kind: 'duplicate', otherIndex: 2, otherRaw: '山田' },
    { index: 7, raw: 'RE:x', kind: 'duplicate', otherIndex: 6, otherRaw: 're:x' },
  ]);
});

test('findRedundant は不正な行を無視し、問題がなければ空を返す', () => {
  assert.deepEqual(findRedundant('re:(未閉じ\nre:(未閉じ\n山田\n'), []);
  assert.deepEqual(findRedundant(''), []);
});

test('addRuleLine は登録した行（前後の空白を除いたもの）を line で返す', () => {
  assert.equal(addRuleLine('', '  src:産経新聞 ').line, 'src:産経新聞');
});

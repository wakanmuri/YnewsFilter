const test = require('node:test');
const assert = require('node:assert/strict');
const { backupFileName, writeMain, readMain, mergeRules, MAIN_FILE } = require('../src/drive.js');

// メモリ上の store（drive-api.js の createStore と同じ read / write）。
function fakeStore(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    async read(name) {
      return files.has(name) ? files.get(name) : null;
    },
    async write(name, text) {
      files.set(name, text);
    },
  };
}

test('backup のファイル名は日付だけ（時刻は入らない）', () => {
  assert.equal(backupFileName(new Date(2026, 11, 4, 9, 5)), 'NGwords-20261204.txt');
  assert.equal(backupFileName(new Date(2026, 0, 1, 0, 0)), 'NGwords-20260101.txt');
});

test('固定のファイル名は NGwords.txt', () => {
  assert.equal(MAIN_FILE, 'NGwords.txt');
});

test('NGwords.txt が無ければ作るだけで、backup は作らない', async () => {
  const store = fakeStore();
  const result = await writeMain(store, '山田\n', new Date(2026, 11, 4));
  assert.deepEqual(result, { changed: true, backedUp: false, backupName: null });
  assert.equal(store.files.get('NGwords.txt'), '山田\n');
  assert.equal(store.files.has('NGwords-20261204.txt'), false);
});

test('内容が変わるときは、旧内容を backup に書いてから更新する', async () => {
  const store = fakeStore({ 'NGwords.txt': '山田\n' });
  const result = await writeMain(store, '山田\n鈴木\n', new Date(2026, 11, 4));
  assert.deepEqual(result, { changed: true, backedUp: true, backupName: 'NGwords-20261204.txt' });
  assert.equal(store.files.get('NGwords-20261204.txt'), '山田\n');
  assert.equal(store.files.get('NGwords.txt'), '山田\n鈴木\n');
});

test('同じ日に何度更新しても backup は 1 つ（旧内容で上書き）', async () => {
  const store = fakeStore({ 'NGwords.txt': 'A\n' });
  await writeMain(store, 'A\nB\n', new Date(2026, 11, 4, 9));
  await writeMain(store, 'A\nB\nC\n', new Date(2026, 11, 4, 18));
  assert.equal(store.files.get('NGwords-20261204.txt'), 'A\nB\n');
  assert.equal(store.files.get('NGwords.txt'), 'A\nB\nC\n');
  const backups = [...store.files.keys()].filter((name) => name.startsWith('NGwords-'));
  assert.equal(backups.length, 1);
});

test('内容が同じなら何も書かない', async () => {
  const store = fakeStore({ 'NGwords.txt': '山田\n' });
  const result = await writeMain(store, '山田\n', new Date(2026, 11, 4));
  assert.deepEqual(result, { changed: false, backedUp: false, backupName: null });
  assert.equal(store.files.has('NGwords-20261204.txt'), false);
});

test('readMain は無いファイルで null を返す', async () => {
  assert.equal(await readMain(fakeStore()), null);
  assert.equal(await readMain(fakeStore({ 'NGwords.txt': 'x' })), 'x');
});

test('mergeRules: Drive が変わっていなければ、ローカルの変更をそのまま使う（許可が切れていた間の追加）', () => {
  assert.equal(mergeRules('A\nB\n', 'A\nB\nC\n', 'A\nB\n'), 'A\nB\nC\n');
});

test('mergeRules: ローカルが変わっていなければ、Drive の内容を読み込む', () => {
  assert.equal(mergeRules('A\nB\n', 'A\nB\n', 'A\nB\nD\n'), 'A\nB\nD\n');
});

test('mergeRules: 両方で足した語は、どちらも残す', () => {
  assert.equal(mergeRules('A\nB\n', 'A\nB\nC\n', 'A\nB\nD\n'), 'A\nB\nC\nD\n');
});

test('mergeRules: 足した語は、ローカルでその前にある行の直後に入れる', () => {
  const base = '# 芸能\nA\n# 政治\nB\n';
  const local = '# 芸能\nA\nC\n# 政治\nB\n';
  const remote = '# 芸能\nA\n# 政治\nB\nD\n';
  assert.equal(mergeRules(base, local, remote), '# 芸能\nA\nC\n# 政治\nB\nD\n');
});

test('mergeRules: 片方で消した語は消え、もう片方の追加は残る', () => {
  assert.equal(mergeRules('A\nB\nC\n', 'A\nC\n', 'A\nB\nC\nD\n'), 'A\nC\nD\n');
  assert.equal(mergeRules('A\nB\nC\n', 'A\nB\nC\nE\n', 'A\nC\n'), 'A\nC\nE\n');
});

test('mergeRules: 最後に揃えた内容が不明なら、どちらの語も消さずに足し合わせる', () => {
  assert.equal(mergeRules(null, 'A\nC\n', 'A\nB\n'), 'A\nC\nB\n');
});

test('mergeRules: 同じ語を両方で足しても 1 つだけ', () => {
  assert.equal(mergeRules('A\n', 'A\nX\n', 'A\nX\n'), 'A\nX\n');
  assert.equal(mergeRules('A\n', 'A\nX\nY\n', 'A\nX\n'), 'A\nX\nY\n');
});

test('mergeRules: 空行は足し引きしない', () => {
  assert.equal(mergeRules('A\n\nB\n', 'A\nB\nC\n', 'A\n\nB\n'), 'A\nB\nC\n');
  assert.equal(mergeRules('A\nB\n', 'A\n\nB\nC\n', 'A\nB\nD\n'), 'A\nB\nC\nD\n');
});

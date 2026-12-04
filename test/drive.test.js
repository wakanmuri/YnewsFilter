const test = require('node:test');
const assert = require('node:assert/strict');
const { backupFileName, writeMain, readMain, MAIN_FILE } = require('../src/drive.js');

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
  assert.deepEqual(result, { changed: true, backedUp: false });
  assert.equal(store.files.get('NGwords.txt'), '山田\n');
  assert.equal(store.files.has('NGwords-20261204.txt'), false);
});

test('内容が変わるときは、旧内容を backup に書いてから更新する', async () => {
  const store = fakeStore({ 'NGwords.txt': '山田\n' });
  const result = await writeMain(store, '山田\n鈴木\n', new Date(2026, 11, 4));
  assert.deepEqual(result, { changed: true, backedUp: true });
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
  assert.deepEqual(result, { changed: false, backedUp: false });
  assert.equal(store.files.has('NGwords-20261204.txt'), false);
});

test('readMain は無いファイルで null を返す', async () => {
  assert.equal(await readMain(fakeStore()), null);
  assert.equal(await readMain(fakeStore({ 'NGwords.txt': 'x' })), 'x');
});

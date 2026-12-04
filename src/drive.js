// 禁止ワードファイル（Google Drive 上）の読み書きルール。保存先の実体には依存しない（store を渡す）。
// store は { read(name) → 文字列 | null, write(name, text) } を持つオブジェクト（drive-folder.js の createStore）。
//
// 保存ファイル:
//   NGwords.txt               … 最新の禁止ワード（固定名）
//   NGwords-yyyymmdd.txt      … 内容を書き換える前の NGwords.txt（同じ日は上書きして 1 日 1 つ）
(function (root) {
  const MAIN_FILE = 'NGwords.txt';

  const pad = (n) => String(n).padStart(2, '0');

  // バックアップのファイル名。時刻は入れない（ファイル数が増えすぎないように日付だけにする）。
  function backupFileName(date) {
    const d = date instanceof Date ? date : new Date(date);
    return `NGwords-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.txt`;
  }

  function readMain(store) {
    return store.read(MAIN_FILE);
  }

  // NGwords.txt を text に更新する。内容が変わる場合は、先に旧内容を backup に書き出す。
  // 戻り値: { changed, backedUp }
  async function writeMain(store, text, date) {
    const old = await store.read(MAIN_FILE);
    if (old === text) return { changed: false, backedUp: false };
    let backedUp = false;
    if (old !== null) {
      await store.write(backupFileName(date || new Date()), old);
      backedUp = true;
    }
    await store.write(MAIN_FILE, text);
    return { changed: true, backedUp };
  }

  const api = { MAIN_FILE, backupFileName, readMain, writeMain };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YnewsDrive = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

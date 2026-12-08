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
  // 戻り値: { changed, backedUp, backupName }（backupName は旧内容を書き出したファイル名、無ければ null）
  async function writeMain(store, text, date) {
    const old = await store.read(MAIN_FILE);
    if (old === text) return { changed: false, backedUp: false, backupName: null };
    let backupName = null;
    if (old !== null) {
      backupName = backupFileName(date || new Date());
      await store.write(backupName, old);
    }
    await store.write(MAIN_FILE, text);
    return { changed: true, backedUp: backupName !== null, backupName };
  }

  // 行に分ける（最後の改行は区切りとして扱い、空の行を余分に作らない）。
  function toLines(text) {
    if (!text) return [];
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return lines;
  }

  // 3 つの内容を行ごとにまとめる。禁止ワードは 1 行に 1 つなので、行の足し引きで考える。
  //   base   … 最後に Drive と揃えた内容（不明なら null）
  //   local  … この端末の今の内容
  //   remote … Drive の今の内容
  // base から local への変更（足した行・消した行）を、remote に当てはめた内容を返す。
  // 足した行は、local でその前にある行の直後に入れる（見出しのコメントの下などに収まるように）。
  // base が不明なときは、どちらの行も消さずに足し合わせる。空の行は足し引きしない。
  function mergeRules(base, local, remote) {
    if (local === remote || base === remote) return local;
    if (base === local) return remote;

    const baseSet = new Set(toLines(base));
    const localLines = toLines(local);
    const localSet = new Set(localLines);
    const removed = new Set([...baseSet].filter((line) => line.trim() !== '' && !localSet.has(line)));
    const result = toLines(remote).filter((line) => !removed.has(line));

    let anchor = -1;
    for (const line of localLines) {
      const at = result.indexOf(line);
      if (at !== -1) {
        anchor = at;
        continue;
      }
      if (line.trim() === '' || baseSet.has(line)) continue; // 空行と、Drive 側で消された行は足さない
      result.splice(anchor + 1, 0, line);
      anchor += 1;
    }

    if (result.length === 0) return '';
    return `${result.join('\n')}\n`;
  }

  const api = { MAIN_FILE, backupFileName, readMain, writeMain, mergeRules };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YnewsDrive = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

// Google Drive for desktop のローカルフォルダ（マイドライブ/YnewsFilter）の読み書き。
// 保存先のフォルダハンドルは IndexedDB に保存する（拡張の origin）。service worker と拡張のページから使う。
// 読み書きの中身（NGwords.txt と backup の扱い）は drive.js が決める。ここはフォルダの出し入れだけ。
(function (root) {
  const HANDLE_DB = 'ynewsfilter';
  const HANDLE_STORE = 'handles';
  const HANDLE_KEY = 'driveDir';

  function openHandleDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(HANDLE_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(HANDLE_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function saveDirHandle(handle) {
    const db = await openHandleDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      tx.objectStore(HANDLE_STORE).put(handle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadDirHandle() {
    const db = await openHandleDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const request = tx.objectStore(HANDLE_STORE).get(HANDLE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  // 保存先を選んで保存する（ユーザー操作から呼ぶ。選択画面が出る）。
  async function pickFolder() {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'ynewsfilter-drive' });
    await saveDirHandle(dir);
    return dir;
  }

  // 読み書きの許可があるか（画面は出さない）。
  async function hasPermission(dir) {
    return (await dir.queryPermission({ mode: 'readwrite' })) === 'granted';
  }

  // 許可を求める（ユーザー操作から呼ぶ。ダイアログが出る）。
  async function requestPermission(dir) {
    return (await dir.requestPermission({ mode: 'readwrite' })) === 'granted';
  }

  // drive.js の readMain / writeMain に渡す store を作る。
  function createStore(dir) {
    return {
      async read(name) {
        try {
          const handle = await dir.getFileHandle(name);
          return await (await handle.getFile()).text();
        } catch (error) {
          if (error && error.name === 'NotFoundError') return null;
          throw error;
        }
      },
      async write(name, text) {
        const handle = await dir.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(text);
        await writable.close();
      },
    };
  }

  const api = { loadDirHandle, saveDirHandle, pickFolder, hasPermission, requestPermission, createStore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YnewsDriveFolder = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

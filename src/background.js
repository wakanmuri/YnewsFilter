// 右クリックメニューからの追加、Google Drive（ローカルフォルダ）との同期（Service Worker）。
// Chrome は Service Worker なので importScripts で読み込む。
// Firefox は manifest の background.scripts で先に読み込み済み（importScripts は無い）。
if (typeof importScripts === 'function') {
  importScripts('matcher.js', 'rules-edit.js', 'drive.js', 'drive-folder.js');
}

const MENU_ID = 'ynews-add-selection';
const FLASH_MS = 1500;
const PULL_INTERVAL_MS = 5 * 60 * 1000; // 記事ページを開くたびに読むと重いので間隔を空ける
const NEED_PERMISSION_TEXT = '保存先フォルダへの許可が必要です（ポップアップの「Drive を許可」を押してください）';

const Drive = globalThis.YnewsDrive;
const Folder = globalThis.YnewsDriveFolder;
let lastPullAt = 0;
let queue = Promise.resolve();

// 読み書きを 1 つずつ順番に行う（編集と読み込みが重ならないように）。
function enqueue(task) {
  queue = queue.then(task).catch((error) => setStatus('error', `Drive の処理に失敗: ${error.message || error}`));
  return queue;
}

function setStatus(kind, text) {
  return chrome.storage.local.set({ driveStatus: { kind, text, at: Date.now() } });
}

// 保存先フォルダの store を返す。フォルダ同期は任意の機能なので、
// フォルダを選んでいない人には何も表示しない（ローカルだけで使う）。選んだあとで許可が切れたときだけ知らせる。
async function folderStore() {
  const dir = await Folder.loadDirHandle();
  if (!dir) {
    await chrome.storage.local.remove('driveStatus');
    return null;
  }
  if (!(await Folder.hasPermission(dir))) {
    await setStatus('need-permission', NEED_PERMISSION_TEXT);
    return null;
  }
  return Folder.createStore(dir);
}

// 右クリックメニューは、スマホ版 Firefox には無い。
const hasMenus = Boolean(chrome.contextMenus);

chrome.runtime.onInstalled.addListener(() => {
  if (!hasMenus) return;
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'YnewsFilter: 「%s」を非表示にする',
    contexts: ['selection'],
  });
});

function flashBadge(text, color) {
  if (!chrome.action.setBadgeText) return;
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), FLASH_MS);
}

if (hasMenus) chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== MENU_ID) return;
  const selected = (info.selectionText || '').trim();

  chrome.storage.local.get({ rulesText: '' }, (items) => {
    const result = globalThis.YnewsRulesEdit.addRuleLine(items.rulesText, selected);
    if (!result.added) {
      flashBadge('!', '#b00020');
      return;
    }
    chrome.storage.local.set({ rulesText: result.text }, () => flashBadge('+', '#1b7f3b'));
  });
});

// ---- Drive への書き込み（禁止ワードが変わったとき） ----
async function pushToDrive(text) {
  const store = await folderStore();
  if (!store) return;
  const { changed, backedUp } = await Drive.writeMain(store, text, new Date());
  await chrome.storage.local.set({ driveSyncedText: text });
  const note = backedUp ? '（前の内容は backup に保存）' : '';
  await setStatus('ok', changed ? `Drive の ${Drive.MAIN_FILE} を更新しました${note}` : 'Drive の内容は最新です');
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.rulesText) return;
  const text = changes.rulesText.newValue || '';
  enqueue(async () => {
    // Drive から読み込んだ内容を反映したときは、書き戻さない。
    const { driveSyncedText } = await chrome.storage.local.get({ driveSyncedText: null });
    if (driveSyncedText === text) return;
    await pushToDrive(text);
  });
});

// ---- Drive からの自動読み込み（記事ページを開いたとき・起動時） ----
async function pullFromDrive(force) {
  if (!force && Date.now() - lastPullAt < PULL_INTERVAL_MS) return;
  lastPullAt = Date.now();

  const store = await folderStore();
  if (!store) return;

  const driveText = await Drive.readMain(store);
  const { rulesText, driveSyncedText } = await chrome.storage.local.get({ rulesText: '', driveSyncedText: null });

  if (driveText === null) {
    // まだ NGwords.txt が無い。ローカルの内容があれば、それを初回として書き出す。
    if (rulesText) await pushToDrive(rulesText);
    return;
  }
  if (driveText === rulesText) {
    await chrome.storage.local.set({ driveSyncedText: driveText });
    await setStatus('ok', `Drive の ${Drive.MAIN_FILE} と同じ内容です`);
    return;
  }
  if (rulesText === driveSyncedText) {
    // ローカルに未反映の変更がない → Drive の最新版を読み込む。
    await chrome.storage.local.set({ driveSyncedText: driveText });
    await chrome.storage.local.set({ rulesText: driveText });
    await setStatus('ok', `Drive の ${Drive.MAIN_FILE} を読み込みました`);
    return;
  }
  // ローカルの変更と Drive の内容が食い違う。どちらを残すか決められないので読み込まない。
  await setStatus('conflict', `ローカルの禁止ワードと Drive の ${Drive.MAIN_FILE} が食い違うため、読み込みませんでした。設定画面で内容を確認して保存してください`);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === 'ynews-pull') {
    enqueue(() => pullFromDrive(Boolean(message.force)));
  }
  // 設定画面の「保存」から呼ばれる。内容が前と同じでも、ローカルの内容で Drive を揃える（食い違いの解消）。
  if (message && message.type === 'ynews-push') {
    enqueue(async () => {
      const { rulesText } = await chrome.storage.local.get({ rulesText: '' });
      await pushToDrive(rulesText);
    });
  }
  return false;
});

chrome.runtime.onStartup.addListener(() => enqueue(() => pullFromDrive(true)));

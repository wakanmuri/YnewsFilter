// 右クリックメニューからの追加、Google Drive（ローカルフォルダ）との同期（Service Worker）。
// Chrome は Service Worker なので importScripts で読み込む。
// Firefox は manifest の background.scripts で先に読み込み済み（importScripts は無い）。
if (typeof importScripts === 'function') {
  importScripts('matcher.js', 'rules-edit.js', 'drive.js', 'drive-folder.js');
}

const MENU_ID = 'ynews-add-selection';
const FLASH_MS = 1500;
const PULL_INTERVAL_MS = 5 * 60 * 1000; // 記事ページを開くたびに読むと重いので間隔を空ける
const NEED_PERMISSION_TEXT = '保存先フォルダへの許可が必要です（ポップアップの「Google Drive を許可」を押してください）';

const Drive = globalThis.YnewsDrive;
const Folder = globalThis.YnewsDriveFolder;
let lastPullAt = 0;
let queue = Promise.resolve();

// 読み書きを 1 つずつ順番に行う（編集と読み込みが重ならないように）。
function enqueue(task) {
  queue = queue.then(task).catch((error) => setStatus('error', `Google Drive の処理に失敗: ${error.message || error}`));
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

// ---- Drive との同期 ----
// ローカルと Google Drive の NGwords.txt を、最後に揃えた内容（driveSyncedText）を基準に行ごとにまとめる。
// 片方だけが変わったときはそちらに揃え、両方が変わったときは、足した語・消した語をどちらも生かす。
// 許可が切れている間に足した語や、別のパソコンで足した語が、上書きで消えないようにするため。
async function syncWithDrive() {
  const store = await folderStore();
  if (!store) return;

  const driveText = await Drive.readMain(store);
  const { rulesText, driveSyncedText } = await chrome.storage.local.get({ rulesText: '', driveSyncedText: null });

  if (driveText === null) {
    // まだ NGwords.txt が無い。ローカルの内容があれば、それを初回として書き出す。
    if (!rulesText) return;
    await Drive.writeMain(store, rulesText, new Date());
    await chrome.storage.local.set({ driveSyncedText: rulesText });
    await setStatus('ok', `Google Drive に ${Drive.MAIN_FILE} を作りました`);
    return;
  }

  const merged = Drive.mergeRules(driveSyncedText, rulesText, driveText);
  // 先に driveSyncedText を更新しておくと、下の rulesText の変更で書き戻しが起きない。
  await chrome.storage.local.set({ driveSyncedText: merged });
  const { backupName } = await Drive.writeMain(store, merged, new Date());
  if (merged !== rulesText) await chrome.storage.local.set({ rulesText: merged });

  const note = backupName ? `（書き換える前の内容は ${backupName} に残しました）` : '';
  if (merged === rulesText && merged === driveText) {
    await setStatus('ok', `Google Drive の ${Drive.MAIN_FILE} と同じ内容です`);
  } else if (merged === driveText) {
    await setStatus('ok', `Google Drive の ${Drive.MAIN_FILE} を読み込みました`);
  } else if (merged === rulesText) {
    await setStatus('ok', `Google Drive の ${Drive.MAIN_FILE} を更新しました${note}`);
  } else {
    await setStatus('ok', `この端末と Google Drive の ${Drive.MAIN_FILE} の変更をまとめました${note}`);
  }
}

// 禁止ワードが変わったら Google Drive にも反映する。
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.rulesText) return;
  const text = changes.rulesText.newValue || '';
  enqueue(async () => {
    // Drive と揃えた結果を反映したときは、もう一度は同期しない。
    const { driveSyncedText } = await chrome.storage.local.get({ driveSyncedText: null });
    if (driveSyncedText === text) return;
    await syncWithDrive();
  });
});

// ---- Drive からの自動読み込み（記事ページを開いたとき・起動時） ----
async function pullFromDrive(force) {
  if (!force && Date.now() - lastPullAt < PULL_INTERVAL_MS) return;
  lastPullAt = Date.now();
  await syncWithDrive();
}

chrome.runtime.onMessage.addListener((message) => {
  if (message && message.type === 'ynews-pull') {
    enqueue(() => pullFromDrive(Boolean(message.force)));
  }
  // 設定画面の「反映」から呼ばれる。内容が前と同じでも、Google Drive と揃え直す。
  if (message && message.type === 'ynews-push') {
    enqueue(() => syncWithDrive());
  }
  return false;
});

chrome.runtime.onStartup.addListener(() => enqueue(() => pullFromDrive(true)));

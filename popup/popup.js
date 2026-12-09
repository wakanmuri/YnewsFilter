(function () {
  const Edit = globalThis.YnewsRulesEdit;
  const form = document.getElementById('addForm');
  const input = document.getElementById('word');
  const list = document.getElementById('list');
  const empty = document.getElementById('empty');
  const count = document.getElementById('count');
  const message = document.getElementById('message');
  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;

  let rulesText = '';

  function showMessage(text, kind) {
    message.className = kind || '';
    message.textContent = text;
  }

  function render() {
    const items = Edit.listRules(rulesText);
    list.replaceChildren();
    for (const item of items) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = item.raw;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove';
      remove.textContent = '×';
      remove.title = '削除';
      remove.addEventListener('click', () => removeAt(item.index, item.raw));
      li.append(code, remove);
      list.appendChild(li);
    }
    empty.hidden = items.length > 0;
    count.textContent = `${items.length} 件`;
  }

  function save(nextText) {
    rulesText = nextText;
    return chrome.storage.local.set({ rulesText: nextText }).then(render);
  }

  function removeAt(index, raw) {
    save(Edit.removeRuleLine(rulesText, index)).then(() => showMessage(`「${raw}」を削除しました`, 'ok'));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = Edit.addRuleLine(rulesText, input.value);
    if (!result.added) {
      showMessage(result.reason, 'error');
      return;
    }
    input.value = '';
    save(result.text).then(() => showMessage(`追加しました「${result.line}」`, 'ok'));
  });

  document.getElementById('openOptions').addEventListener('click', (event) => {
    event.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  const driveBox = document.getElementById('driveBox');
  const driveStatus = document.getElementById('driveStatus');
  const driveAllow = document.getElementById('driveAllow');

  // Google Drive の同期状態。許可が必要なときだけ「Google Drive を許可」を出す（ボタンは操作なので、ここで許可を求められる）。
  function showDriveStatus(state) {
    if (!state) {
      driveBox.hidden = true;
      return;
    }
    driveBox.hidden = false;
    driveStatus.className = `hint ${state.kind === 'ok' ? 'ok' : 'error'}`;
    driveStatus.textContent = state.text;
    driveAllow.hidden = state.kind !== 'need-permission';
  }

  // 許可のダイアログはユーザー操作から出す必要があるため、ボタンから呼ぶ。
  driveAllow.addEventListener('click', async () => {
    const Folder = globalThis.YnewsDriveFolder;
    const dir = await Folder.loadDirHandle();
    if (!dir) {
      // 保存先が未設定。選ぶのは設定画面で行う。
      chrome.runtime.openOptionsPage();
      return;
    }
    if (await Folder.requestPermission(dir)) {
      chrome.runtime.sendMessage({ type: 'ynews-pull', force: true });
    } else {
      showDriveStatus({ kind: 'error', text: 'Google Drive フォルダへのアクセスが許可されませんでした' });
    }
  });

  // Firefox では、Yahoo!ニュースのページへのアクセス許可が入れた直後に付いていないことがある。
  // 許可が無いと記事を隠せないので、ここで知らせて、ボタンから許可を求める（Chrome は入れた時点で付く）。
  const YAHOO_ORIGINS = { origins: ['https://news.yahoo.co.jp/*'] };
  const accessBox = document.getElementById('accessBox');
  async function checkAccess() {
    if (!chrome.permissions || !chrome.permissions.contains) return;
    accessBox.hidden = await chrome.permissions.contains(YAHOO_ORIGINS);
  }
  document.getElementById('accessAllow').addEventListener('click', async () => {
    await chrome.permissions.request(YAHOO_ORIGINS);
    checkAccess();
  });
  checkAccess();

  chrome.storage.local.get({ rulesText: '', driveStatus: null }, (items) => {
    rulesText = items.rulesText;
    render();
    showDriveStatus(items.driveStatus);
    // スマホではキーボードが勝手に開かないよう、フォーカスしない。
    if (!matchMedia('(pointer: coarse)').matches) input.focus();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.rulesText) {
      rulesText = changes.rulesText.newValue;
      render();
    }
    if (changes.driveStatus) showDriveStatus(changes.driveStatus.newValue);
  });
})();

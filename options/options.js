(function () {
  const M = globalThis.YnewsMatcher;
  const Edit = globalThis.YnewsRulesEdit;
  const Drive = globalThis.YnewsDrive;
  const textarea = document.getElementById('rules');
  const saveButton = document.getElementById('save');
  const status = document.getElementById('status');
  const errorsEl = document.getElementById('errors');
  const warningsEl = document.getElementById('warnings');
  const sample = document.getElementById('sample');
  const testResult = document.getElementById('testResult');
  document.getElementById('version').textContent = `v${chrome.runtime.getManifest().version}`;

  let parsed = M.parseRules('');

  function showErrors() {
    errorsEl.replaceChildren();
    for (const err of parsed.errors) {
      const p = document.createElement('div');
      p.textContent = `${err.line} 行目: ${err.message}`;
      errorsEl.appendChild(p);
    }
  }

  // 重複や、ほかの語に含まれていて効果のない行。保存は止めない。
  function showWarnings() {
    warningsEl.replaceChildren();
    for (const item of Edit.findRedundant(textarea.value)) {
      const p = document.createElement('div');
      const where = `${item.otherIndex + 1} 行目「${item.otherRaw}」`;
      p.textContent =
        item.kind === 'duplicate'
          ? `${item.index + 1} 行目「${item.raw}」: ${where}と重複しています`
          : `${item.index + 1} 行目「${item.raw}」: ${where}があるため不要です`;
      warningsEl.appendChild(p);
    }
  }

  function reparse() {
    parsed = M.parseRules(textarea.value);
    showErrors();
    showWarnings();
    runTest();
  }

  function runTest() {
    const value = sample.value.trim();
    testResult.className = '';
    if (!value) {
      testResult.textContent = '';
      return;
    }
    const hit = M.findMatchingRule(parsed.rules, [value]);
    if (hit) {
      testResult.className = 'error';
      testResult.textContent = `非表示になります（一致ルール: ${hit.raw}）`;
    } else {
      testResult.className = 'ok';
      testResult.textContent = '表示されます（一致するルールなし）';
    }
  }

  // 保存すると rulesText が変わり、background.js が Google Drive の NGwords.txt も更新する。
  saveButton.addEventListener('click', async () => {
    reparse();
    if (parsed.errors.length > 0) {
      status.className = 'error';
      status.textContent = '不正なルールがあるため反映しませんでした';
      return;
    }
    await chrome.storage.local.set({ rulesText: textarea.value });
    // 内容が前と同じでも Drive と揃えたいので、明示的に書き込みを依頼する。
    chrome.runtime.sendMessage({ type: 'ynews-push' });
    status.className = 'ok';
    status.textContent = `反映しました（${parsed.rules.length} 件）`;
  });

  textarea.addEventListener('input', () => {
    status.textContent = '';
    reparse();
  });
  sample.addEventListener('input', runTest);

  // 書き出し。保存場所を選ぶ画面（showSaveFilePicker）が使えるブラウザでは、毎回場所を選んでもらう。
  // 使えないブラウザ（Firefox など）は、ブラウザのダウンロード先（スマホは「ダウンロード」フォルダ）に保存する。
  const EXPORT_NAME = 'NGwords.txt';
  const canPickSaveFile = typeof window.showSaveFilePicker === 'function';
  if (!canPickSaveFile) {
    document.getElementById('exportHint').innerHTML =
      '書き出すと、入力欄の中身が <code>NGwords.txt</code> として、ブラウザのダウンロード先（スマホでは「ダウンロード」フォルダ）に保存されます。読み込んだ内容は「反映」を押すまで使われません。';
  }

  document.getElementById('export').addEventListener('click', async () => {
    if (canPickSaveFile) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: EXPORT_NAME,
          id: 'ynewsfilter-export',
          types: [{ description: 'テキスト', accept: { 'text/plain': ['.txt'] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(textarea.value);
        await writable.close();
        status.className = 'ok';
        status.textContent = `「${handle.name}」に書き出しました`;
      } catch (error) {
        if (error && error.name === 'AbortError') return; // 選択画面を閉じただけ
        status.className = 'error';
        status.textContent = `書き出しに失敗しました: ${error.message || error}`;
      }
      return;
    }
    const blob = new Blob([textarea.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = EXPORT_NAME;
    link.click();
    URL.revokeObjectURL(url);
    status.className = 'ok';
    status.textContent = `${EXPORT_NAME} をダウンロード先に書き出しました`;
  });

  const importFile = document.getElementById('importFile');
  document.getElementById('import').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', async () => {
    const file = importFile.files[0];
    if (!file) return;
    textarea.value = await file.text();
    importFile.value = '';
    status.className = '';
    status.textContent = '読み込みました（「反映」を押すまで使われません）';
    reparse();
  });

  // ---- Google Drive（Drive for desktop のローカルフォルダ）----
  // 保存・追加・削除のたびに NGwords.txt が更新される（background.js）。ここでは保存先の指定と、
  // Google Drive の NGwords.txt を textarea に読み込む操作（保存するまで反映されない）を行う。
  const Folder = globalThis.YnewsDriveFolder;
  const driveHint = document.getElementById('driveHint');
  const driveButtons = ['driveChange', 'driveLoad'].map((id) => document.getElementById(id));

  function setDriveHint(text, kind) {
    driveHint.className = `hint ${kind || ''}`.trim();
    driveHint.textContent = text;
  }

  // background.js の最新の同期結果を表示する。
  function showDriveStatus(driveStatus) {
    if (!driveStatus) return;
    setDriveHint(driveStatus.text, driveStatus.kind === 'ok' ? 'ok' : 'error');
  }

  // 許可を求める（ユーザー操作から呼ぶ）。
  async function ensurePermission(dir) {
    if (!(await Folder.requestPermission(dir))) {
      throw new Error('フォルダへのアクセスが許可されませんでした');
    }
  }

  // 今の保存先フォルダの名前を出す。ブラウザはフォルダの名前だけを教え、場所（パス）は教えない。
  const driveFolder = document.getElementById('driveFolder');
  function showDriveFolder(dir) {
    driveFolder.textContent = dir ? `「${dir.name}」フォルダ` : '未設定';
  }
  if (window.showDirectoryPicker) {
    Folder.loadDirHandle().then(showDriveFolder, () => showDriveFolder(null));
  } else {
    driveFolder.textContent = 'このブラウザでは使えません';
  }

  document.getElementById('driveChange').addEventListener('click', async () => {
    try {
      const dir = await Folder.pickFolder();
      showDriveFolder(dir);
      await ensurePermission(dir);
      chrome.runtime.sendMessage({ type: 'ynews-pull', force: true });
      setDriveHint(`保存先を「${dir.name}」にしました。Google Drive の内容を確認しています…`, 'ok');
    } catch (error) {
      if (error && error.name === 'AbortError') return; // 選択画面を閉じただけ
      setDriveHint(`失敗しました: ${error.message || error}`, 'error');
    }
  });

  document.getElementById('driveLoad').addEventListener('click', async () => {
    try {
      const dir = await Folder.loadDirHandle();
      if (!dir) {
        setDriveHint('保存先が未設定です。「保存先を選ぶ（変更）」を押してください。', 'error');
        return;
      }
      await ensurePermission(dir);
      const text = await Drive.readMain(Folder.createStore(dir));
      if (text === null) {
        setDriveHint(`Google Drive に ${Drive.MAIN_FILE} がまだありません。禁止ワードを追加すると作られます。`, 'error');
        return;
      }
      textarea.value = text;
      reparse();
      setDriveHint(`読み込みました（「反映」を押すと使われ、Google Drive の ${Drive.MAIN_FILE} も更新されます）`, 'ok');
    } catch (error) {
      setDriveHint(`読み込みに失敗しました: ${error.message || error}`, 'error');
    }
  });

  if (!window.showDirectoryPicker) {
    driveButtons.forEach((button) => (button.disabled = true));
    // Brave は File System Access API を初期状態で無効にしている（navigator.brave は Brave だけにある）。
    const message = navigator.brave
      ? 'Brave ではこの機能が初期状態で無効です。brave://flags/#file-system-access-api を開いて「Enabled」にし、Brave を再起動してください。'
      : 'このブラウザではフォルダとの同期を使えません（パソコン版の Chrome・Edge で使えます）。禁止ワードは「テキストに書き出す」で保存できます。';
    setDriveHint(message, 'error');
  }

  const BLOCK_KEYS = [
    'blockAds',
    'blockSideAds',
    'blockLive',
    'blockYcomTrend',
    'blockYcomTopic',
    'blockSurgeWords',
    'blockThreads',
    'blockFollowYcom',
  ];
  for (const key of BLOCK_KEYS) {
    document.getElementById(key).addEventListener('change', (event) => {
      chrome.storage.local.set({ [key]: event.target.checked });
    });
  }

  chrome.storage.local.get(
    {
      rulesText: '',
      blockAds: true,
      blockSideAds: true,
      blockLive: true,
      blockYcomTrend: true,
      blockYcomTopic: true,
      blockSurgeWords: true,
      blockThreads: true,
      blockFollowYcom: true,
      driveStatus: null,
    },
    (items) => {
      textarea.value = items.rulesText;
      reparse();
      for (const key of BLOCK_KEYS) {
        document.getElementById(key).checked = items[key];
      }
      showDriveStatus(items.driveStatus);
    }
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.driveStatus) showDriveStatus(changes.driveStatus.newValue);
  });
})();

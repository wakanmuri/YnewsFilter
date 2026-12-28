// Yahoo!ニュースの記事カードを、禁止ワードに一致したら非表示にする。
// 記事カードは「記事へのリンク（/articles/）を含む要素」として探す。クラス名はハッシュ化されるため使わない。
// 広告・ライブ枠・ヤフコメ トレンドなどの枠は、設定で ON/OFF できる。
(function () {
  const M = globalThis.YnewsMatcher;
  const Edit = globalThis.YnewsRulesEdit;
  // 記事リンクと、トピックス欄の見出しリンク（/pickup/ かつ data-cl-params に tpc_ を含むもの）。
  const ARTICLE_SELECTOR = 'a[href*="/articles/"], a[href*="/pickup/"][data-cl-params*="tpc_"]';
  // 記事カードで媒体名の前に出る印。媒体名と取り違えないよう取り除く。
  const BADGE_LABEL = /^専門家が推薦中\s*/;
  const HIDDEN_ATTR = 'data-ynews-hidden';
  const BLOCK_ATTR = 'data-ynews-block';
  const ADD_ATTR = 'data-ynews-add';
  const BADGE_ID = 'ynews-filter-badge';
  const FEED_END_ID = 'ynews-feed-end';
  const LIST_ID = 'ynews-filter-list';
  // 読み込み中の枠が見えたまま、この時間だけ記事が増えなければ、一覧の終わりとみなす。
  const FEED_END_WAIT_MS = 8000;
  const DEBOUNCE_MS = 100;
  const DEFAULT_BLOCK_OPTIONS = {
    blockAds: true,
    blockSideAds: true,
    blockLive: true,
    blockYcomTrend: true,
    blockYcomTopic: true,
    blockSurgeWords: true,
    blockThreads: true,
    blockFollowYcom: true,
  };

  let rules = [];
  let rulesText = '';
  let popover = null;
  let listPanel = null;
  let blockOptions = { ...DEFAULT_BLOCK_OPTIONS };
  let timer = null;
  // 一時的に全件表示するフラグ。ページを再読み込みすると false に戻る（ルールは変更しない）。
  let revealAll = false;
  let badge = null;
  let badgeCount = null;
  let badgeToggle = null;
  let badgeList = null;

  // 見出しテキストで枠を探し、#contentsWrap 直下の要素を返す（見つからなければ見出しの section か見出し自身）。
  // パソコン版の枠用。
  function blockByHeading(text) {
    return [...document.querySelectorAll('h2')]
      .filter((h) => h.textContent.trim() === text)
      .map((h) => {
        let el = h;
        let parent = h.parentElement;
        while (parent && parent.id !== 'contentsWrap' && parent !== document.body) {
          el = parent;
          parent = parent.parentElement;
        }
        if (parent && parent.id === 'contentsWrap') return el;
        return h.closest('section') || h;
      });
  }

  const HEADING_SELECTOR = 'h1, h2, h3, h4';
  const startsWithLabel = (el, label) => el.textContent.trim().startsWith(label);

  // スマホ版の枠用。label で始まる文字を手がかりに、その枠だけを返す。
  // スマホ版には #contentsWrap が無く、近くの section が記事一覧全体のこともあるので、
  // 「文字が label で始まり、ほかの見出しを含まない」あいだだけ親へ広げる。
  // 見出しと中身が別々の箱で並んでいるとき（親の文字も label で始まるとき）は、
  // 次の見出しを含む箱の手前までを枠とみなす。
  // inLink: リンクの中の文字も手がかりにする（記事タイトルを誤って拾わないよう、既定は false）。
  function frameByLabel(label, { inLink = false } = {}) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue.trim().startsWith(label)) continue;
      const start = node.parentElement;
      if (!start || (!inLink && start.closest('a'))) continue;
      const ownHeadings = new Set(start.matches(HEADING_SELECTOR) ? [start] : []);
      const hasOtherHeading = (el) => [...el.querySelectorAll(HEADING_SELECTOR)].some((h) => !ownHeadings.has(h));
      let el = start;
      while (el.parentElement && el.parentElement !== document.body) {
        const parent = el.parentElement;
        if (!startsWithLabel(parent, label) || hasOtherHeading(parent)) break;
        el = parent;
      }
      found.push(el);
      const parent = el.parentElement;
      if (parent && parent !== document.body && startsWithLabel(parent, label)) {
        for (
          let next = el.nextElementSibling;
          next && !next.matches(HEADING_SELECTOR) && !next.querySelector(HEADING_SELECTOR);
          next = next.nextElementSibling
        ) {
          found.push(next);
        }
      }
    }
    return found;
  }

  const BLOCKS = [
    {
      key: 'blockAds',
      // 広告枠は記事リンクを含まないため、広告の目印の class/id で探し、所属する li を隠す。
      // スマホ版の記事一覧の上にあるお知らせ枠（id が「inf_」で始まる）は、LINE NEWS の宣伝のときだけ隠す。
      // 同じ枠に Yahoo! からのお知らせが出ることもあるため、枠ごと一律には隠さない。
      find: () => [
        ...[...document.querySelectorAll('[class*="yads_ad"], [id^="vr_yads"]')].map(
          (el) => el.closest('li') || el
        ),
        ...[...document.querySelectorAll('[id^="inf_"]')].filter(
          (el) => el.textContent.includes('LINE NEWS') || el.querySelector('a[href^="https://u.lin.ee/"]')
        ),
        // スマホ版のヘッダーの下に出る宣伝の行（「毎日引けるくじ」など）。行全体が 1 つのリンクで、
        // 右の「ログイン」も一緒に消えるが、ログインはメニュー（≡）からもできる。
        ...document.querySelectorAll('#yjsmhPremHeader'),
      ],
    },
    {
      key: 'blockSideAds',
      // 右カラムの広告は id が「yads_」で始まる div（記事フィードの外）。iframe 側の id は除く。
      // 広告の外側には高さを持つ 1 子だけの枠があり、そのまま隠すと隙間が残るため、枠ごと隠して詰める。
      find: () => {
        const wrapperOf = (el) => {
          let w = el;
          while (
            w.parentElement &&
            w.parentElement.children.length === 1 &&
            w.parentElement.closest('#yjnSub') &&
            w.parentElement.id !== 'yjnSub' &&
            w.parentElement.id !== 'yjnFixableArea'
          ) {
            w = w.parentElement;
          }
          return w;
        };
        const ads = [...document.querySelectorAll('[id^="yads_"]')].filter(
          (el) => el.tagName !== 'IFRAME' && !el.closest('#newsFeed')
        );
        return [...new Set(ads.map(wrapperOf))];
      },
    },
    {
      key: 'blockLive',
      // パソコン版は見出し（h2）、スマホ版は「Yahoo!ニュース ライブ」で始まるリンクの行。
      find: () => {
        const pc = blockByHeading('Yahoo!ニュース ライブ');
        return pc.length ? pc : frameByLabel('Yahoo!ニュース ライブ', { inLink: true });
      },
    },
    { key: 'blockYcomTrend', find: () => blockByHeading('ヤフコメ トレンド') },
    // スマートフォン版（Firefox など）の枠。見出しやリンクの文字で探す。
    { key: 'blockYcomTopic', find: () => frameByLabel('ヤフコメで話題') },
    { key: 'blockSurgeWords', find: () => frameByLabel('急上昇ワード') },
    { key: 'blockThreads', find: () => frameByLabel('みんなのスレッド') },
    { key: 'blockFollowYcom', find: () => frameByLabel('フォロー中のヤフコメを見る', { inLink: true }) },
  ];

  function applyBlocks() {
    for (const block of BLOCKS) {
      // 一時的に全件表示中は、枠の非表示もすべて解除する。
      const enabled = !revealAll && blockOptions[block.key] !== false;
      const targets = new Set(enabled ? block.find() : []);
      for (const el of targets) {
        el.style.display = 'none';
        el.setAttribute(BLOCK_ATTR, block.key);
      }
      // 無効になった、または対象外になった枠は元に戻す。
      document.querySelectorAll(`[${BLOCK_ATTR}="${block.key}"]`).forEach((el) => {
        if (!targets.has(el)) {
          el.style.display = '';
          el.removeAttribute(BLOCK_ATTR);
        }
      });
    }
  }

  function cardOf(link) {
    return link.closest('li') || link.closest('article') || link.parentElement;
  }

  // 照合対象: タイトルと、メディア名。
  // メディア名は「最初に見つかる短い span」。ランキングではカード全体がリンクになり、
  // 順位の数字（span）もリンク内にあるため、数字だけのものは除く。
  // 見出し: リンクの中で、いちばん長い文字のまとまり。
  // スマホ版やランキングではカード全体がリンクで、媒体名・日時・コメント数も中に入るため、
  // リンク全体の文字ではなく、文字を直接持つ要素ごとに比べる。日時（time）を含む要素は除く。
  function titleOf(link) {
    let best = '';
    const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent.trim() || el.closest(`[${ADD_ATTR}], time`)) continue;
      const text =
        el === link
          ? [...link.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim()
          : el.querySelector('time') ? '' : el.textContent.trim();
      if (text.length > best.length) best = text;
    }
    return best || link.textContent.trim();
  }

  function fieldsOf(card, link) {
    const title = titleOf(link);
    let media = '';
    for (const span of card.querySelectorAll('span')) {
      if (span.closest('button')) continue;
      // 媒体名の前に付く「専門家が推薦中」の印は除く（印だけの span は飛ばす）。
      const text = span.textContent.trim().replace(BADGE_LABEL, '');
      // 数字だけ（ランキングの順位）と、記号だけ（スマホ版トピックスの「;」など）は媒体名ではない。
      if (text && text.length <= 40 && !/^\d+$/.test(text) && /[\p{L}]/u.test(text)) {
        media = text;
        break;
      }
    }
    return [title, media];
  }

  // タイトルから、禁止ワードの候補になりそうな語を取り出す（空白・記号・括弧で区切る）。
  function wordsOf(title) {
    const parts = title
      .split(/[\s「」『』（）()【】\[\]、。・！？!?：:…／\/｜|"'“”‘’]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && s.length <= 20);
    return [...new Set(parts)].slice(0, 8);
  }

  let popoverAnchor = null;

  // Esc キーで小窓を閉じる。編集欄以外にフォーカスがあっても効くよう、ページ全体で受ける。
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && popover) {
      event.preventDefault();
      closePopover();
    }
  }, true);

  function closePopover() {
    if (popover) {
      popover.remove();
      popover = null;
    }
    popoverAnchor = null;
    window.removeEventListener('scroll', repositionPopover);
    window.removeEventListener('resize', repositionPopover);
  }

  // 小窓を、表示エリアの中に収まる位置に置く。
  // 「非表示」ボタンのすぐ下に置き、下に収まらず上なら収まるときは、ボタンの上に置く。
  // 位置は表示エリア（viewport）基準の fixed にして、スクロールや画面の幅・高さの変化のたびに置き直す。
  function placePopover(anchor) {
    if (!popover) return;
    const margin = 8;
    // 画面より大きくならないよう、幅と高さを表示エリアに合わせる（はみ出す分は小窓の中でスクロールする）。
    popover.style.maxWidth = `${window.innerWidth - margin * 2}px`;
    popover.style.maxHeight = `${window.innerHeight - margin * 2}px`;
    popover.style.overflowY = 'auto';
    const rect = anchor.getBoundingClientRect();
    const width = popover.offsetWidth;
    const height = Math.min(popover.offsetHeight, window.innerHeight - margin * 2);
    let top = rect.bottom + 4;
    if (top + height > window.innerHeight - margin && rect.top - 4 - height >= margin) top = rect.top - 4 - height;
    // 上にも下にも余裕がないときは、表示エリアの中に戻す（ページ末尾近くの非表示ボタンでも見切れないように）。
    top = Math.min(top, window.innerHeight - margin - height);
    top = Math.max(top, margin);
    let left = Math.min(rect.right - width, window.innerWidth - width - margin);
    left = Math.max(left, margin);
    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
  }

  function repositionPopover() {
    if (!popover || !popoverAnchor) return;
    // 追加した語で記事が隠れると、「非表示」ボタンも表示されなくなり、位置が 0 になって左上へ飛ぶ。
    // 表示されていない間は今の位置を保つ。
    if (popoverAnchor.getClientRects().length === 0) return;
    placePopover(popoverAnchor);
  }

  // 禁止ワードを選ぶ小さなメニュー。タイトル全体は候補にしない（語句単位で登録する）。
  function openPopover(anchor, card, link) {
    closePopover();
    const [title, media] = fieldsOf(card, link);

    popover = document.createElement('div');
    popover.style.cssText = [
      // 表示エリアに対する位置にして、画面の外へはみ出さないようにする（位置は placePopover で決める）。
      'position:fixed', 'z-index:2147483647', 'background:#fff', 'color:#222',
      'border:1px solid #bbb', 'border-radius:6px', 'box-shadow:0 4px 12px rgba(0,0,0,.2)',
      'padding:8px', 'font:13px/1.4 sans-serif', 'display:flex', 'flex-direction:column',
      'gap:6px', 'width:280px', 'box-sizing:border-box',
    ].join(';');

    const message = document.createElement('div');
    message.style.cssText = 'color:#b00020;font-size:12px;min-height:14px;';

    // 追加しても閉じない（続けて別の語も足せるように）。閉じるのは「閉じる」ボタンだけ。
    function addWord(value) {
      const result = Edit.addRuleLine(rulesText, value);
      if (!result.added) {
        message.style.color = '#b00020';
        message.textContent = result.reason;
        return;
      }
      rulesText = result.text; // 保存の反映を待たずに、続けて追加したときの重複チェックに使う
      chrome.storage.local.set({ rulesText: result.text });
      message.style.color = '#1b7f3b';
      message.textContent = `追加しました「${result.line}」`;
    }

    function section(label) {
      const head = document.createElement('div');
      head.textContent = label;
      head.style.cssText = 'color:#555;font-size:12px;margin-top:2px;';
      return head;
    }

    function chip(label, value = label) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'padding:3px 8px;cursor:pointer;border:1px solid #bbb;border-radius:12px;background:#f7f7f7;';
      // 押しても登録はせず、編集欄に入れるだけ。「追加」を押したときに登録する。
      button.addEventListener('click', () => {
        editInput.value = value;
        message.textContent = '';
        editInput.focus();
      });
      return button;
    }

    // 小窓のボタン。ページ側の CSS に左右されにくいよう、見た目をすべて指定する。
    function styleButton(button, primary) {
      button.style.cssText = [
        'appearance:none', 'cursor:pointer', 'font:bold 12px/1 sans-serif', 'padding:4px 10px',
        'border-radius:4px', 'min-width:48px',
        primary ? 'background:#1a73e8;color:#fff;border:1px solid #1a73e8' : 'background:#fff;color:#333;border:1px solid #999',
      ].join(';');
    }

    const chips = document.createElement('div');
    chips.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;';

    // タイトルを編集欄に入れ、語だけを残して追加してもらう（リンクのため文字列は選択できないことがあるため）。
    // タイトル全体をそのまま登録する操作は受け付けない。
    popover.appendChild(section('タイトルを編集して、語だけ残して追加（正規表現は re: で始める）'));
    const editInput = document.createElement('input');
    editInput.type = 'text';
    editInput.value = title;
    editInput.style.cssText = 'width:100%;box-sizing:border-box;padding:4px;font:13px sans-serif;';
    const editAdd = document.createElement('button');
    editAdd.type = 'button';
    editAdd.textContent = '追加';
    styleButton(editAdd, true);
    editAdd.style.alignSelf = 'flex-end';
    editAdd.addEventListener('click', () => {
      const value = editInput.value.trim();
      if (value === title) {
        message.textContent = 'タイトル全体は登録できません。語だけ残してください';
        return;
      }
      addWord(value);
    });
    editInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        editAdd.click();
      }
    });
    popover.append(editInput, editAdd);

    popover.appendChild(section('この記事の語（押すと編集欄に入る）'));
    if (media) {
      // 媒体名（執筆元）だけを対象にする場合と、タイトルを含めてどこでも一致させる場合を分けて選べる。
      chips.appendChild(chip(`${media}（媒体名のみ）`, `src:${media}`));
      chips.appendChild(chip(`${media}（どこでも）`, media));
    }
    for (const word of wordsOf(title)) chips.appendChild(chip(word));
    popover.appendChild(chips);

    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;justify-content:space-between;align-items:center;';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '閉じる';
    styleButton(close, false);
    close.addEventListener('click', closePopover);
    footer.appendChild(close);
    popover.append(message, footer);

    document.body.appendChild(popover);
    popoverAnchor = anchor;
    window.addEventListener('scroll', repositionPopover, { passive: true });
    window.addEventListener('resize', repositionPopover);
    placePopover(anchor);
    editInput.focus();
    editInput.select();
  }

  // 文字を切り取って見せている枠（overflow が visible でない祖先）の重なり。
  // スマホ版の見出しは 3 行などで切られ、見えない行の文字も矩形を持つため、それを除くのに使う。
  function clipBoxOf(el, root) {
    let box = null;
    for (let a = el; a && a !== root.parentElement; a = a.parentElement) {
      const style = getComputedStyle(a);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const r = a.getBoundingClientRect();
      box = box
        ? { left: Math.max(box.left, r.left), top: Math.max(box.top, r.top), right: Math.min(box.right, r.right), bottom: Math.min(box.bottom, r.bottom) }
        : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    }
    return box;
  }

  // 要素内の、見えている文字が占める矩形（写真などの要素の箱は含めない）。
  function textRects(el) {
    const rects = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || node.parentElement.closest(`[${ADD_ATTR}]`)) continue;
      const clip = clipBoxOf(node.parentElement, el);
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const box = clip
          ? { left: Math.max(r.left, clip.left), top: Math.max(r.top, clip.top), right: Math.min(r.right, clip.right), bottom: Math.min(r.bottom, clip.bottom) }
          : r;
        if (box.right > box.left && box.bottom > box.top) rects.push(box);
      }
    }
    return rects;
  }

  // ボタンと文字の重なりの面積の合計。接しているだけでも窮屈に見えるため、文字の周り 2px も含める。
  function overlapArea(rect, texts) {
    const gap = 2;
    let area = 0;
    for (const r of texts) {
      const w = Math.min(rect.right, r.right + gap) - Math.max(rect.left, r.left - gap);
      const h = Math.min(rect.bottom, r.bottom + gap) - Math.max(rect.top, r.top - gap);
      if (w > 0 && h > 0) area += w * h;
    }
    return area;
  }

  // ボタンは右下に置く。文字に重なるときは、右上（トピックス欄の写真枠など、見出しが下端にあるカード）、
  // 左下（スマホ版の、左に写真があるカード）の順に試し、重なりの少ないところに置く。
  const BUTTON_SPOTS = [
    { top: '', bottom: '4px', left: '', right: '30px' },
    { top: '4px', bottom: '', left: '', right: '30px' },
    { top: '', bottom: '4px', left: '4px', right: '' },
  ];
  const TOUCH_AREA = 25; // px²。2px の余白に、ボタンの縁が接する程度
  function placeAddButton(button, card) {
    const setSpot = (spot) => Object.assign(button.style, spot);
    setSpot(BUTTON_SPOTS[0]);
    if (!button.getBoundingClientRect().width) return; // 非表示中のカードは測れない
    const texts = textRects(card);
    let best = null;
    for (const spot of BUTTON_SPOTS) {
      setSpot(spot);
      // 文字の周りの余白に少しかかるだけ（面積が小さい）なら、重なりなしとみなして位置をそろえる。
      const raw = overlapArea(button.getBoundingClientRect(), texts);
      const area = raw <= TOUCH_AREA ? 0 : raw;
      if (!best || area < best.area) best = { spot, area };
      if (area === 0) break;
    }
    setSpot(best.spot);
  }

  // 記事カードの右下に「非表示」ボタンを付ける（文字列の選択が不要）。
  function ensureAddButton(card, link) {
    const existing = card.querySelector(`:scope > [${ADD_ATTR}]`);
    if (existing) {
      placeAddButton(existing, card); // 文字の折り返しが変わっていることがあるので置き直す
      return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute(ADD_ATTR, '');
    button.textContent = '非表示';
    button.title = '禁止ワードを追加';
    button.style.cssText = [
      'position:absolute', 'z-index:2',
      'font:11px/1.4 sans-serif', 'padding:2px 6px', 'border:1px solid #999',
      'border-radius:4px', 'background:#fff', 'color:#555', 'cursor:pointer',
    ].join(';');
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openPopover(button, card, link);
    });
    if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
    card.appendChild(button);
    placeAddButton(button, card);
  }

  // 記事 ID（/articles/<ID>）。記事ページでは、ページ送り（?page=2）なども同じ記事 ID を指す。
  function articleIdOf(path) {
    const m = /\/articles\/([^/?#]+)/.exec(path);
    return m ? m[1] : null;
  }

  function applyCards() {
    const seen = new Set();
    let hiddenNow = 0;
    const currentId = articleIdOf(location.pathname);
    document.querySelectorAll(ARTICLE_SELECTOR).forEach((link) => {
      // 今読んでいる記事自身へのリンク（ページ番号・「次へ」など）は記事カードではない。
      if (currentId && articleIdOf(link.pathname) === currentId) return;
      const card = cardOf(link);
      if (!card || seen.has(card)) return;
      seen.add(card);
      ensureAddButton(card, link);

      const [title, source] = fieldsOf(card, link);
      const hit = rules.length ? M.findMatchingRule(rules, [title], source) : null;
      if (hit && !revealAll) {
        hiddenNow += 1;
        card.style.display = 'none';
        card.setAttribute(HIDDEN_ATTR, hit.raw);
      } else if (card.hasAttribute(HIDDEN_ATTR)) {
        card.style.display = '';
        card.removeAttribute(HIDDEN_ATTR);
      }
    });
    return hiddenNow;
  }

  // スマホ版の「あなたにおすすめ」（#newsFeed）は、スクロールで 50 件ずつ読み込み、600〜700 件ほどで止まる。
  // 止まったあとも「読み込み中」の灰色の枠（#newsFeed 直下の li）が残るので、
  // 枠が見えたまま記事が増えなければ、枠を隠して「記事はここまで」と知らせる。
  let feedLoader = null;
  let feedEndTimer = null;
  let feedEndCount = -1; // 終わりとみなしたときの件数（-1 はまだ終わっていない）
  const feedItemCount = () => document.querySelectorAll('#newsFeed > ul > li').length;
  const loaderObserver = new IntersectionObserver((entries) => {
    const entry = entries[entries.length - 1];
    clearTimeout(feedEndTimer);
    if (entry.isIntersecting) waitForFeedEnd(feedItemCount());
  });

  // 枠が見えているあいだ、記事が増えていれば待ち直す（増えた記事がすべて隠れると、枠は見えたままになる）。
  function waitForFeedEnd(count) {
    feedEndTimer = setTimeout(() => {
      if (!feedLoader || !feedLoader.isConnected || feedEndCount >= 0) return;
      const now = feedItemCount();
      if (now === count) markFeedEnd(count);
      else waitForFeedEnd(now);
    }, FEED_END_WAIT_MS);
  }

  function markFeedEnd(count) {
    feedEndCount = count;
    feedLoader.style.display = 'none';
    if (!document.getElementById(FEED_END_ID)) {
      const note = document.createElement('p');
      note.id = FEED_END_ID;
      note.textContent = 'YnewsFilter: 記事はここまでです。新しい記事を見るには、ページを再読み込みしてください。';
      note.style.cssText = 'margin:16px;padding:12px;text-align:center;font:14px/1.5 sans-serif;color:#555;background:#f3f3f3;border-radius:6px';
      feedLoader.after(note);
    }
  }

  function watchFeedEnd() {
    const loader = document.querySelector('#newsFeed > li');
    // 終わりとみなしたあとで記事が増えたら（遅れて読み込まれたら）、元に戻す。
    if (feedEndCount >= 0 && feedItemCount() !== feedEndCount) {
      feedEndCount = -1;
      if (feedLoader) feedLoader.style.display = '';
      document.getElementById(FEED_END_ID)?.remove();
    }
    if (loader === feedLoader) return;
    if (feedLoader) loaderObserver.unobserve(feedLoader);
    feedLoader = loader;
    if (feedLoader) loaderObserver.observe(feedLoader);
  }

  function applyAll() {
    applyBlocks();
    updateBadge(applyCards());
    watchFeedEnd();
  }

  function scheduleApply() {
    clearTimeout(timer);
    timer = setTimeout(applyAll, DEBOUNCE_MS);
  }

  function setRulesFromText(text) {
    rulesText = text || '';
    rules = M.parseRules(rulesText).rules;
    applyAll();
  }

  // 非表示中の記事と、それを隠した語の一覧。
  function renderList() {
    if (!badgeList) return;
    const body = badgeList.lastElementChild;
    body.replaceChildren();
    const hidden = [...document.querySelectorAll(`[${HIDDEN_ATTR}]`)];
    if (hidden.length === 0) {
      const empty = document.createElement('div');
      empty.textContent = revealAll ? '一時的に全件表示中です' : '非表示中の記事はありません';
      empty.style.cssText = 'color:#ccc;padding:4px 0;';
      body.appendChild(empty);
      return;
    }
    for (const card of hidden) {
      const link = card.querySelector(ARTICLE_SELECTOR);
      const row = document.createElement('div');
      row.style.cssText = 'padding:4px 0;border-bottom:1px solid #555;';
      const title = document.createElement('div');
      title.textContent = link ? titleOf(link).slice(0, 60) : '(タイトル不明)';
      const reason = document.createElement('div');
      reason.textContent = `← 語：${card.getAttribute(HIDDEN_ATTR)}`;
      reason.style.cssText = 'color:#ffd27a;font-size:12px;';
      row.append(title, reason);
      body.appendChild(row);
    }
  }

  // 一覧を開く。右下の表示の真上に置き、見出しの行に「閉じる」を付ける。
  // スマホでは右下の表示が 2 行になって背が高いので、実際の高さから位置を決める。
  function openList() {
    badgeList = document.createElement('div');
    badgeList.id = LIST_ID;
    badgeList.style.cssText = [
      'position:fixed', 'right:12px', `bottom:${12 + badge.offsetHeight + 8}px`, 'z-index:2147483647',
      'background:#333', 'color:#fff', 'font:12px/1.4 sans-serif',
      'border-radius:6px', 'box-shadow:0 2px 8px rgba(0,0,0,.3)', 'width:min(320px, calc(100vw - 24px))',
      'max-height:50vh', 'display:flex', 'flex-direction:column', 'box-sizing:border-box',
    ].join(';');
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border-bottom:1px solid #555;';
    const label = document.createElement('span');
    label.textContent = '非表示中の記事';
    label.style.cssText = 'font-weight:bold;';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '閉じる';
    close.style.cssText = 'font:inherit;cursor:pointer;border:1px solid #fff;background:transparent;color:#fff;border-radius:4px;padding:2px 10px;';
    close.addEventListener('click', closeList);
    head.append(label, close);
    const body = document.createElement('div');
    body.style.cssText = 'overflow-y:auto;padding:4px 10px 8px;';
    badgeList.append(head, body);
    document.body.appendChild(badgeList);
    renderList();
  }

  function closeList() {
    if (!badgeList) return;
    badgeList.remove();
    badgeList = null;
  }

  // スマホなど幅の狭い画面。帯を 1 行に詰め、下へスクロールしているあいだは隠す。
  const narrowScreen = window.matchMedia('(max-width: 600px)');
  const SCROLL_THRESHOLD = 8; // px。指の小さなぶれでは出し入れしない
  let lastScrollY = window.scrollY;
  let badgeTucked = false;

  function setBadgeTucked(tucked) {
    if (!badge || tucked === badgeTucked) return;
    badgeTucked = tucked;
    badge.style.transform = tucked ? 'translateY(calc(100% + 24px))' : '';
  }

  window.addEventListener(
    'scroll',
    () => {
      const y = window.scrollY;
      const delta = y - lastScrollY;
      if (Math.abs(delta) < SCROLL_THRESHOLD) return;
      lastScrollY = y;
      // 一覧を開いているあいだと、幅の広い画面では隠さない。ページの先頭付近では出しておく。
      if (!narrowScreen.matches || badgeList || y < 100) setBadgeTucked(false);
      else setBadgeTucked(delta > 0);
    },
    { passive: true }
  );

  // 画面右下の小さな表示。非表示件数、一覧、一時的な全件表示の切り替え。
  function ensureBadge() {
    if (badge) return;
    badge = document.createElement('div');
    badge.id = BADGE_ID;
    badge.style.cssText = [
      'position:fixed', 'right:12px', 'bottom:12px', 'z-index:2147483647',
      'background:#333', 'color:#fff', 'font:13px/1.4 sans-serif',
      'padding:6px 10px', 'border-radius:6px', 'box-shadow:0 2px 8px rgba(0,0,0,.3)',
      'display:flex', 'gap:8px', 'align-items:center', 'white-space:nowrap',
      'transition:transform .2s ease',
    ].join(';');

    badgeCount = document.createElement('button');
    badgeCount.type = 'button';
    badgeCount.style.cssText = 'font:inherit;cursor:pointer;border:none;background:transparent;color:#fff;padding:0;text-decoration:underline;';
    badgeCount.addEventListener('click', () => (badgeList ? closeList() : openList()));

    badgeToggle = document.createElement('button');
    badgeToggle.type = 'button';
    badgeToggle.style.cssText = 'font:inherit;cursor:pointer;border:1px solid #fff;background:transparent;color:#fff;border-radius:4px;padding:2px 8px;';
    badgeToggle.addEventListener('click', () => {
      revealAll = !revealAll;
      applyAll();
    });

    badge.append(badgeCount, badgeToggle);
    document.body.appendChild(badge);
  }

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  function updateBadge(hiddenNow) {
    if (rules.length === 0) {
      if (badge) badge.style.display = 'none';
      if (badgeList) renderList();
      return;
    }
    ensureBadge();
    badge.style.display = 'flex';
    // 同じ文字なら書き換えない（無駄な DOM の変化を起こさない）。
    // スマホなど幅の狭い画面では、1 行に収まる短い文字にする。
    if (narrowScreen.matches) {
      setText(badgeCount, revealAll ? '全件表示中' : `${hiddenNow}件非表示`);
      setText(badgeToggle, revealAll ? '適用' : '全件表示');
    } else {
      setText(badgeCount, revealAll ? 'YnewsFilter: 一時的に全件表示中' : `YnewsFilter: ${hiddenNow} 件を非表示（一覧）`);
      setText(badgeToggle, revealAll ? 'フィルターを適用' : '一時的に全件表示');
    }
    if (badgeList) renderList();
  }

  chrome.storage.local.get({ rulesText: '', ...DEFAULT_BLOCK_OPTIONS }, (items) => {
    // 既定値は DEFAULT_BLOCK_OPTIONS から取る
    for (const key of Object.keys(DEFAULT_BLOCK_OPTIONS)) {
      blockOptions[key] = items[key];
    }
    setRulesFromText(items.rulesText);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const key of Object.keys(DEFAULT_BLOCK_OPTIONS)) {
      if (changes[key]) blockOptions[key] = changes[key].newValue;
    }
    if (changes.rulesText) {
      rulesText = changes.rulesText.newValue || '';
      rules = M.parseRules(rulesText).rules;
    }
    if (changes.rulesText || Object.keys(DEFAULT_BLOCK_OPTIONS).some((k) => changes[k])) {
      applyAll();
    }
  });

  // Yahoo!ニュースは SPA 的に記事を差し替えるため、DOM 変化を監視して再適用する。
  // 拡張機能自身の表示（右下の件数・小窓・「非表示」ボタン）の書き換えは無視する。
  // 無視しないと、件数の書き換え → 再適用 → 件数の書き換え… と空回りし続け、スマホでは画面が固まる。
  const isOwnNode = (node) => {
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return !!el && (el.closest(`#${BADGE_ID}, #${LIST_ID}, #${FEED_END_ID}, [${ADD_ATTR}]`) || (popover && popover.contains(el)));
  };
  const isOwnChange = (record) =>
    isOwnNode(record.target) ||
    [...record.addedNodes, ...record.removedNodes].every((n) => n === popover || n === badgeList || isOwnNode(n));
  new MutationObserver((records) => {
    if (!records.every(isOwnChange)) scheduleApply();
  }).observe(document.body, { childList: true, subtree: true });
  // 幅が変わると見出しの折り返しが変わり、「非表示」ボタンが文字に重なることがあるため置き直す。
  window.addEventListener('resize', scheduleApply);

  // 記事ページを開いたとき、Drive の最新版を読み込むよう background に頼む（間隔は background 側で制限する）。
  try {
    chrome.runtime.sendMessage({ type: 'ynews-pull' }).catch(() => {});
  } catch (e) {
    // 拡張を更新した直後など、接続できないときは何もしない
  }
})();

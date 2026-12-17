// 禁止ワード（rulesText）の行単位の編集。DOM に依存しない純粋関数。
// ポップアップ・右クリックメニュー・テストから使う。解析は matcher.js の parseRules に任せる。
(function (root) {
  const MAX_LINE_LENGTH = 200;

  function splitLines(text) {
    return String(text || '').split(/\r?\n/);
  }

  // 登録済みの禁止ワードを、元テキストの行番号つきで返す（空行・コメント行は除く）。
  function listRules(text) {
    return splitLines(text)
      .map((line, index) => ({ index, raw: line.trim() }))
      .filter((item) => item.raw && !item.raw.startsWith('#'));
  }

  // 1 行を解析したルール。不正な行は null。
  function parseOne(line) {
    const parsed = root.YnewsMatcher.parseRules(line);
    return parsed.rules[0] || null;
  }

  // 同じ意味のルールかを比べるためのキー。src: / re: の書き方（大文字小文字・あとの空白）の違いは同じとみなす。
  // 語そのものの大文字小文字は区別する（abc と ABC は別の語）。
  function ruleKey(rule) {
    const body = rule.kind === 'regex' ? rule.re.source : rule.needle;
    return `${rule.target}|${rule.kind}|${body}`;
  }

  // a（部分一致の語）が登録されていれば、b は追加しても隠れる記事が増えない。
  // 通常の語は媒体名にも効くので、src: の語も含めて覆う。src: の語は src: の語だけを覆う。
  function covers(a, b) {
    if (a.kind !== 'text' || b.kind !== 'text') return false;
    if (!b.needle.includes(a.needle)) return false;
    if (a.needle === b.needle && a.target === b.target) return false; // 重複として別に扱う
    return a.target === 'title' || b.target === 'source';
  }

  // 重複している行と、ほかの語に含まれていて効果のない行を返す。
  // kind: 'duplicate'（前の行と同じ）または 'covered'（other の語があれば不要）。
  function findRedundant(text) {
    const items = listRules(text)
      .map((item) => ({ ...item, rule: parseOne(item.raw) }))
      .filter((item) => item.rule);
    const result = [];
    const firstByKey = new Map();
    for (const item of items) {
      const key = ruleKey(item.rule);
      const first = firstByKey.get(key);
      if (first) {
        result.push({ index: item.index, raw: item.raw, kind: 'duplicate', other: first });
        continue;
      }
      firstByKey.set(key, item);
      const coverer = items.find((other) => covers(other.rule, item.rule));
      if (coverer) result.push({ index: item.index, raw: item.raw, kind: 'covered', other: coverer });
    }
    return result.map(({ index, raw, kind, other }) => ({
      index,
      raw,
      kind,
      otherIndex: other.index,
      otherRaw: other.raw,
    }));
  }

  // 1 行を追加する。成功時は { text, added: true, line }（line は登録した行）、失敗時は { text, added: false, reason } を返す。
  function addRuleLine(text, rawLine) {
    const line = String(rawLine || '').trim();
    if (!line) return { text, added: false, reason: '空の語は登録できません' };
    if (/[\r\n]/.test(line)) return { text, added: false, reason: '改行を含む語は登録できません' };
    if (line.length > MAX_LINE_LENGTH) return { text, added: false, reason: `長すぎます（${MAX_LINE_LENGTH} 文字以内）` };
    if (line.startsWith('#')) return { text, added: false, reason: '「#」で始まる語はコメント扱いになります' };

    const parsed = root.YnewsMatcher.parseRules(line);
    if (parsed.errors.length > 0) {
      return { text, added: false, reason: parsed.errors[0].message };
    }

    const rule = parsed.rules[0];
    const existing = listRules(text)
      .map((item) => ({ raw: item.raw, rule: parseOne(item.raw) }))
      .filter((item) => item.rule);
    const same = existing.find((item) => ruleKey(item.rule) === ruleKey(rule));
    if (same) {
      const reason = same.raw === line ? '登録済みです' : `登録済みです（「${same.raw}」）`;
      return { text, added: false, reason };
    }
    const coverer = existing.find((item) => covers(item.rule, rule));
    if (coverer) {
      return { text, added: false, reason: `「${coverer.raw}」が登録済みのため、追加しても変わりません` };
    }

    // 新しい語は先頭に足す（最近足した語ほど上に来て、見つけやすいように）。
    const body = String(text || '').replace(/^(?:[ \t]*\r?\n)+/, '').replace(/\s*$/, '');
    const next = body ? `${line}\n${body}\n` : `${line}\n`;
    return { text: next, added: true, line };
  }

  // 指定した行番号の行を削除する。範囲外なら何もしない。
  function removeRuleLine(text, index) {
    const lines = splitLines(text);
    if (index < 0 || index >= lines.length) return text;
    lines.splice(index, 1);
    return lines.join('\n');
  }

  // 書き出しファイル名: yyyymmdd-HHmm.txt（ローカル時刻）。
  function exportFileName(date) {
    const pad = (n) => String(n).padStart(2, '0');
    const d = date instanceof Date ? date : new Date(date);
    const ymd = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    const hm = `${pad(d.getHours())}${pad(d.getMinutes())}`;
    return `${ymd}-${hm}.txt`;
  }

  const api = { listRules, findRedundant, addRuleLine, removeRuleLine, exportFileName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YnewsRulesEdit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

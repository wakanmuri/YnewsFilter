// 禁止ワードの解析と照合。DOM に依存しない純粋関数だけを置く（node --test で検証する）。
//
// ルールの書式（1 行 1 ルール）:
//   - 空行と「#」で始まる行は無視する
//   - 「re:」で始まる行は正規表現（大文字小文字を区別する）    例: re:^PR.*
//     区別しないときは (?i:…) で囲む                           例: re:(?i:abc)
//   - 「src:」で始まる行は、媒体名（執筆元）だけを対象にする    例: src:産経新聞 / src:re:新聞$
//   - それ以外は部分一致（大文字小文字を区別する）            例: 産経新聞
//   - 「src:」は記事タイトルには効かず、媒体名だけに効く。タイトルに含まれる語で媒体名を隠さないため。
(function (root) {
  const REGEX_PREFIX = 're:';
  const SOURCE_PREFIX = 'src:';
  const MAX_PATTERN_LENGTH = 200;

  function parseRules(text) {
    const rules = [];
    const errors = [];
    String(text || '')
      .split(/\r?\n/)
      .forEach((raw, index) => {
        const line = raw.trim();
        if (!line || line.startsWith('#')) return;
        const lineNo = index + 1;

        let body = line;
        let target = 'title';
        if (body.toLowerCase().startsWith(SOURCE_PREFIX)) {
          target = 'source';
          body = body.slice(SOURCE_PREFIX.length).trim();
          if (!body) {
            errors.push({ line: lineNo, message: '媒体名が空です' });
            return;
          }
        }

        if (body.toLowerCase().startsWith(REGEX_PREFIX)) {
          const source = body.slice(REGEX_PREFIX.length).trim();
          if (!source) {
            errors.push({ line: lineNo, message: '正規表現が空です' });
            return;
          }
          if (source.length > MAX_PATTERN_LENGTH) {
            errors.push({ line: lineNo, message: `正規表現が長すぎます（${MAX_PATTERN_LENGTH} 文字以内）` });
            return;
          }
          try {
            rules.push({ kind: 'regex', target, raw: line, re: new RegExp(source) });
          } catch (e) {
            errors.push({ line: lineNo, message: `正規表現が不正です: ${e.message}` });
          }
          return;
        }

        rules.push({ kind: 'text', target, raw: line, needle: body });
      });
    return { rules, errors };
  }

  function ruleMatches(rule, value) {
    if (rule.kind === 'regex') return rule.re.test(value);
    return value.includes(rule.needle);
  }

  // titleFields: 記事タイトルなど、タイトル側の照合対象（src: のルールには使わない）。
  // source: 媒体名（執筆元）。src: のルールだけがこれと照合する。
  // 最初に一致したルールを返す。
  function findMatchingRule(rules, titleFields, source) {
    for (const field of titleFields || []) {
      if (!field) continue;
      for (const rule of rules) {
        if (rule.target !== 'source' && ruleMatches(rule, field)) return rule;
      }
    }
    // 通常のルールは従来どおり媒体名にも一致する。src: のルールは媒体名だけに一致する。
    if (source) {
      for (const rule of rules) {
        if (ruleMatches(rule, source)) return rule;
      }
    }
    return null;
  }

  const api = { parseRules, findMatchingRule };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.YnewsMatcher = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

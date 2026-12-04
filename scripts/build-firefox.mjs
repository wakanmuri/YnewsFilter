// Firefox 用の拡張機能一式を dist/firefox に作る。
// Chrome 用の manifest.json を元に、Firefox に必要な差分だけを足す:
//   - background: Firefox は Service Worker ではなく、scripts で読み込む（importScripts が無いため、依存ファイルも並べる）
//   - browser_specific_settings: アドオン ID（署名とインストールに必要）と、対応する最低バージョン
// 使い方: npm run build:firefox
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'firefox');
const COPY = ['src', 'popup', 'options', 'icons', 'LICENSE'];

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

manifest.background = {
  scripts: ['src/matcher.js', 'src/rules-edit.js', 'src/drive.js', 'src/drive-folder.js', 'src/background.js'],
};
manifest.browser_specific_settings = {
  gecko: {
    id: 'ynewsfilter@wakanmuri.github.io',
    strict_min_version: '128.0',
    // 禁止ワードなどのデータは外部に送らない（Mozilla の署名に必要な申告）。
    data_collection_permissions: { required: ['none'] },
  },
  // スマホ版 Firefox（Android）。ファイルからのインストールに対応した版以降。
  gecko_android: { strict_min_version: '128.0' },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const name of COPY) cpSync(join(root, name), join(out, name), { recursive: true });
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Firefox 用の一式を作りました: ${out}`);

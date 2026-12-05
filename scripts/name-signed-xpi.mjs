// 署名済みの xpi を、Release に添付する名前（ynewsfilter-<版>.xpi）でコピーする。
// 版付きの名前にしておくと、スマホで古い版と名前がぶつからず「(1)」が付かない。
// 使い方: npm run sign:firefox の最後に自動で実行される。
import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'dist', 'firefox-signed');
const { version } = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const signed = readdirSync(dir).filter((name) => name.endsWith(`-${version}.xpi`) && !name.startsWith('ynewsfilter-'));
if (signed.length !== 1) {
  console.error(`dist/firefox-signed に ${version} の署名済み xpi が 1 つだけ見つかりません: ${signed.join(', ') || 'なし'}`);
  process.exit(1);
}
const out = join(dir, `ynewsfilter-${version}.xpi`);
copyFileSync(join(dir, signed[0]), out);
console.log(`Release に添付するファイル: ${out}`);

#!/bin/sh
# Firefox 用の署名を、1Password に保存した API キーで行う（1Password CLI の op が必要）。
# キーは op から読んで、そのまま npm run sign:firefox に渡す。画面には出さない。
# エントリ名は OP_JWT_ITEM で変えられる。項目名は「JWT issuer」と「JWT secret」。
# 使い方: npm run sign:firefox:op
set -eu

item="${OP_JWT_ITEM:-Firefox JWT sign}"
WEB_EXT_API_KEY="$(op item get "$item" --fields 'label=JWT issuer' --reveal)"
WEB_EXT_API_SECRET="$(op item get "$item" --fields 'label=JWT secret' --reveal)"
if [ -z "$WEB_EXT_API_KEY" ] || [ -z "$WEB_EXT_API_SECRET" ]; then
  echo "1Password の「$item」から JWT issuer / JWT secret を読めませんでした" >&2
  exit 1
fi
export WEB_EXT_API_KEY WEB_EXT_API_SECRET
exec npm run sign:firefox

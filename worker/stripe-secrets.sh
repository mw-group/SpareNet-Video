#!/bin/zsh
# Puts the two Stripe secrets on Cloudflare. Run by the person who owns them, in their own terminal.
# Both are typed or pasted, never shown and never written to a file. Run it again to go from test to live.
set -e -o pipefail
cd "${0:A:h}"
WRANGLER=${WRANGLER:-../../portal/node_modules/.bin/wrangler}
read -rs "KEY?Stripe 密钥（rk_ 或 sk_ 开头，粘贴后回车，不显示）: "; echo
read -rs "HOOK?Webhook 签名密钥（whsec_ 开头，粘贴后回车，不显示）: "; echo
KEY=${KEY//[[:space:]]/}; HOOK=${HOOK//[[:space:]]/}
case "$KEY" in
  rk_test_?*|sk_test_?*) mode="测试模式" ;;
  rk_live_?*|sk_live_?*) mode="正式模式（真钱）" ;;
  *) echo "第一个不是 Stripe 密钥，什么都没有上传。"; exit 1 ;;
esac
[[ "$HOOK" == whsec_?* ]] || { echo "第二个不是 whsec_ 开头，什么都没有上传。"; exit 1; }
echo "这是${mode}的密钥。两个必须来自同一个模式。"
read -r "ok?输入 y 上传: "
[[ "$ok" == y ]] || { echo "什么都没有上传。"; exit 1; }
print -rn -- "{\"STRIPE_SECRET_KEY\":\"$KEY\",\"STRIPE_WEBHOOK_SECRET\":\"$HOOK\"}" | "$WRANGLER" secret bulk
echo "完成。"

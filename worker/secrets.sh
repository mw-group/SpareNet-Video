#!/bin/zsh
# Puts the secrets of the hosted service on Cloudflare. Run by the person who owns them, in their own terminal.
# The model keys and the gate token come from files in ~/keys; the site password is typed and never shown.
set -e -o pipefail
cd "${0:A:h}"
WRANGLER=${WRANGLER:-../../portal/node_modules/.bin/wrangler}
for f in game-anthropic.key game-openai.key comfy-access.env; do
  [[ -s ~/keys/$f ]] || { echo "没有找到 ~/keys/$f，什么都没有上传。"; exit 1; }
done
read -r "GATE_USER?网站访问用户名（英文或数字）: "
while :; do
  read -rs "GATE_PASSWORD?网站访问密码（至少 10 位，输入时不显示）: "; echo
  read -rs "again?再输入一次: "; echo
  if [[ "$GATE_PASSWORD" != "$again" ]]; then echo "两次不一样，请重新输入。"
  elif (( ${#GATE_PASSWORD} < 10 )); then echo "太短了，至少 10 位。"
  else break; fi
done
[[ -n "$GATE_USER" && "$GATE_USER" != *:* ]] || { echo "用户名不能为空，也不能有冒号。什么都没有上传。"; exit 1; }
export GATE_USER GATE_PASSWORD
node -e '
const { readFileSync } = require("node:fs"), { homedir } = require("node:os");
const read = (f) => readFileSync(homedir() + "/keys/" + f, "utf8").trim();
const access = Object.fromEntries(read("comfy-access.env").split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
const all = {
  ANTHROPIC_API_KEY: read("game-anthropic.key"), OPENAI_API_KEY: read("game-openai.key"),
  CF_ACCESS_CLIENT_ID: access.CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET: access.CF_ACCESS_CLIENT_SECRET,
  GATE_USER: process.env.GATE_USER, GATE_PASSWORD: process.env.GATE_PASSWORD,
};
for (const [k, v] of Object.entries(all)) if (!v) { console.error("缺少 " + k); process.exit(1); }
process.stdout.write(JSON.stringify(all));
' | $WRANGLER secret bulk
echo "完成。"

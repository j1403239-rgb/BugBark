#!/bin/sh
# 中継をDockerで動かす。空いているポートを選んで .env に残し、次からも同じポートを使う。
# 新しい版に替えたときも、これを実行する。
cd "$(dirname "$0")" || exit 1

# $1 のポートで動かす。0: 動いた、1: ポートが使われている、それ以外の失敗ではここで終わる
try_port() {
  admin=$(($1 + 1))
  if output=$(BUGBARK_PORT=$1 BUGBARK_ADMIN_PORT=$admin docker compose up -d 2>&1); then
    return 0
  fi
  # 言い回しはOSで違うが、使われているポートの番号はどれにも出る
  case $output in *":$1"* | *":$admin"*) return 1 ;; esac
  echo "$output"
  echo "中継を始められませんでした。"
  exit 1
}

finish() {
  echo "中継が動いています。このPCで http://localhost:$(($1 + 1))/ を開いてください。"
  exit 0
}

if ! docker info >/dev/null 2>&1; then
  echo "Dockerが動いていません。Dockerを起動してから、もう一度実行してください。"
  exit 1
fi
docker compose build || exit 1

saved=$(sed -n 's/^BUGBARK_PORT=\([0-9][0-9]*\).*/\1/p' .env 2>/dev/null | tail -n 1)
if [ -n "$saved" ]; then
  try_port "$saved" && finish "$saved"
  echo "いつものポート（${saved}番か$((saved + 1))番）を、ほかのアプリが使っています。"
  echo "そのアプリを止めてからもう一度実行すれば、参加した人はそのままつながります。"
  printf "別のポートに替えますか？ 参加した人全員に、招待コードを出し直すことになります。 [y/N] "
  read -r answer
  case $answer in [yY]*) ;; *) exit 1 ;; esac
fi

for port in 47800 47810 47820 47830 47840 47850 47860 47870 47880 47890; do
  try_port "$port" || continue
  others=$(grep -v '^BUGBARK_\(ADMIN_\)\{0,1\}PORT=' .env 2>/dev/null)
  {
    [ -z "$others" ] || printf '%s\n' "$others"
    printf 'BUGBARK_PORT=%s\nBUGBARK_ADMIN_PORT=%s\n' "$port" "$((port + 1))"
  } >.env
  finish "$port"
done
echo "空いているポートが見つかりませんでした（47800〜47891番）。"
exit 1

#!/usr/bin/env bash
#
# 배포. 서버에서 실행되는 부분. 로컬에서는 scripts/deploy.ps1 이 이 파일을 올려 부른다.
#
# ⚠️ 제출 당일에 손으로 하는 단계가 하나라도 남아 있으면 그게 사고가 난다.
#    시드·재시작·검증을 전부 여기에 넣고, 실패하면 즉시 멈춘다.

set -euo pipefail

APP=/var/www/sinsakkyo
SERVICE=sinsakkyo-api

cd "$APP"

echo "── 정적 파일 권한 ──"
# ⚠️ 이걸 빼면 사이트가 흰 화면이 된다.
#    Windows 에서 scp 로 올린 디렉터리는 drwx------ 로 떨어질 때가 있고,
#    그러면 nginx(www-data)가 assets/ 안으로 못 들어가 JS·CSS 가 403 이 된다.
#    index.html 은 정상이라 / 는 200 을 내주므로, 헬스체크만 보면 멀쩡해 보인다.
find "$APP/dist" -type d -exec chmod 755 {} +
find "$APP/dist" -type f -exec chmod 644 {} +
chmod 755 "$APP" "$APP/dist"
echo "dist 권한 정리 완료"

echo ""
echo "── 의존성 ──"
npm ci --omit=dev --no-audit --no-fund

echo ""
echo "── 원형 시드 (몇 번 돌려도 안전) ──"
# 이게 없으면 /api/forge 가 "존재하지 않는 재료" 로 전부 400 을 낸다.
# 클라가 보낸 archetypeId 를 서버가 DB 로 확인하기 때문이다.
node dist-server/seed.js

echo ""
echo "── 재시작 ──"
sudo systemctl restart "$SERVICE"
sleep 3

echo ""
echo "── 검증 ──"
PORT_LINE=$(grep -E '^PORT=' "$APP/.env" 2>/dev/null || echo "PORT=3000")
PORT="${PORT_LINE#PORT=}"

HEALTH=$(curl -s -m 10 "http://127.0.0.1:${PORT}/health" || true)
if [ -z "$HEALTH" ]; then
  echo "❌ API 가 응답하지 않는다. 로그:"
  sudo journalctl -u "$SERVICE" -n 30 --no-pager
  exit 1
fi
echo "health: $HEALTH"

case "$HEALTH" in
  *'"llm":"ready"'*)      echo "✅ LLM 활성 — 새 조합을 만들 수 있다" ;;
  *'"llm":"cache-only"'*) echo "⚠️  ANTHROPIC_API_KEY 없음 — 캐시에 있는 조합만 동작한다" ;;
esac

echo ""
echo "── 외부 확인 ──"
curl -s -o /dev/null -w "root  %{http_code}  %{time_total}s\n" -m 15 https://t1514.p.ssafy.io/
curl -s -o /dev/null -w "usage %{http_code}\n" -m 15 https://t1514.p.ssafy.io/api/forge/usage

# ★ / 가 200 이라는 것은 index.html 이 있다는 뜻일 뿐이다.
#   실제로 게임이 뜨려면 index.html 이 **가리키는** JS·CSS 가 받아져야 한다.
#   2026-08-03 에 여기를 안 봐서 흰 화면을 배포하고도 "배포 완료" 를 찍었다.
echo ""
echo "── 에셋 확인 (흰 화면 방지) ──"
INDEX=$(curl -s -m 15 https://t1514.p.ssafy.io/)
ASSETS=$(echo "$INDEX" | grep -oE '/assets/[A-Za-z0-9._-]+' | sort -u)
if [ -z "$ASSETS" ]; then
  echo "❌ index.html 에서 에셋 참조를 찾지 못했다"
  exit 1
fi
FAIL=0
for a in $ASSETS; do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "https://t1514.p.ssafy.io$a")
  if [ "$CODE" = "200" ]; then
    echo "  ✅ $a  $CODE"
  else
    echo "  ❌ $a  $CODE"
    FAIL=1
  fi
done

if [ "$FAIL" = "1" ]; then
  echo ""
  echo "❌ 에셋을 못 받는다 — 지금 사이트는 흰 화면이다. 배포 실패로 처리한다."
  sudo tail -n 5 /var/log/nginx/error.log
  exit 1
fi

echo ""
echo "배포 완료."

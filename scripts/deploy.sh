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

echo ""
echo "배포 완료."

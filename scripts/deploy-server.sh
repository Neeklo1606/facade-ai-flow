#!/usr/bin/env bash
# Выкладка ГАЙКИ на свой сервер одной командой (02.12.2026, вместо Publish в Lovable).
#
#   scripts/deploy-server.sh            # выложить текущий main
#   SERVER=root@host scripts/deploy-server.sh
#
# Порядок (правило владельца «деплой = сверка + коммит + пуш»):
#   1. Локально: дерево чистое, ветка main, забрано из GitHub, main запушен.
#   2. Сервер: в /srv/gaika нет ручных правок, его коммит есть в истории main. Иначе стоп:
#      сначала забрать серверную версию в код.
#   3. Сервер: тот же коммит, nginx и сертификат для доменов из deploy/.env (DOMAIN, DEMO_DOMAIN),
#      сборка app и demo, миграции, перезапуск, проверка ответа.
# Смена домена: поменять DOMAIN / DEMO_DOMAIN в /srv/gaika/deploy/.env, направить A-записи
# на сервер и запустить скрипт: он сам выпустит сертификат и пересоберёт адреса в сборке.
set -euo pipefail

SERVER="${SERVER:-root@neeklo.ru}"
DIR="${DIR:-/srv/gaika}"

say() { printf '\n== %s\n' "$*"; }

say "1. Локальный код"
[ -z "$(git status --porcelain)" ] || { echo "Есть незакоммиченные правки: закоммитьте их"; exit 1; }
[ "$(git rev-parse --abbrev-ref HEAD)" = "main" ] || { echo "Выкладка только из main"; exit 1; }
git fetch -q origin
git merge --ff-only -q origin/main || { echo "main разошёлся с GitHub: слейте вручную"; exit 1; }
git push -q origin main
TARGET="$(git rev-parse HEAD)"
echo "main = ${TARGET:0:7}, запушен"

say "2. Сверка сервера"
ssh -o BatchMode=yes "$SERVER" "cd $DIR && git fetch -q origin && \
  [ -z \"\$(git status --porcelain)\" ] || { echo 'На сервере ручные правки:'; git status --short; exit 3; }; \
  git merge-base --is-ancestor HEAD $TARGET || { echo 'Коммит сервера не в истории main'; exit 3; }; \
  echo \"сервер на \$(git rev-parse --short HEAD), чисто\""

say "3. Выкладка"
ssh -o BatchMode=yes "$SERVER" "bash -s" <<EOF
set -euo pipefail
cd $DIR
git checkout -q $TARGET
set -a; . deploy/.env; set +a
C="docker compose -p gaika -f docker-compose.yml -f deploy/compose.shared-host.yml --env-file deploy/.env"

site() { # домен порт
  local conf=/etc/nginx/sites-enabled/\$1.conf
  if [ ! -f /etc/letsencrypt/live/\$1/fullchain.pem ]; then
    [ -f \$conf ] || printf 'server {\n listen 80;\n listen [::]:80;\n server_name %s;\n location ^~ /.well-known/acme-challenge/ { root /var/www/letsencrypt; }\n location / { return 301 https://\$host\$request_uri; }\n}\n' \$1 > \$conf
    nginx -t -q 2>/dev/null && systemctl reload nginx
    certbot certonly --webroot -w /var/www/letsencrypt -d \$1 --non-interactive --agree-tos --keep-until-expiring -q
    rm -f \$conf
  fi
  if [ ! -f \$conf ]; then
    sed -e "s/__DOMAIN__/\$1/g" -e "s/__PORT__/\$2/g" deploy/nginx-site.conf.template > \$conf
    nginx -t -q 2>/dev/null && systemctl reload nginx
    echo "nginx: \$1 -> \$2"
  fi
}
site "\$DOMAIN" "\${APP_PORT:-3470}"
site "\$DEMO_DOMAIN" "\${DEMO_PORT:-3471}"

\$C build app demo migrate < /dev/null > /srv/gaika-build.log 2>&1 || { tail -30 /srv/gaika-build.log; exit 4; }
\$C up -d db < /dev/null
# stdin закрыт: иначе compose run съедает остаток этого скрипта
\$C --profile tools run --rm -T migrate < /dev/null | tail -2
\$C up -d app demo < /dev/null
sleep 10
for u in "https://\$DOMAIN/robots.txt" "https://\$DEMO_DOMAIN/"; do
  code=\$(curl -s -o /dev/null -w '%{http_code}' "\$u"); echo "\$u -> \$code"
  [ "\$code" = 200 ] || { docker logs --tail 30 gaika-app-1; exit 5; }
done
docker logs --since 1m gaika-app-1 2>&1 | grep -iE 'error|exception' | head -5 || true
docker logs --since 1m gaika-demo-1 2>&1 | grep -iE 'error|exception' | head -5 || true
echo "выложено: \$(git rev-parse --short HEAD)"
EOF

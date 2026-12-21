#!/usr/bin/env bash
# Captura o baseline de SCHEMA (sem dados) do Supabase e gera uma cópia
# sanitizada para revisão. Nada é commitado automaticamente e nenhum
# segredo é gravado: a conexão vem da CLI linkada ou de DATABASE_URL
# presente só no ambiente do operador.
#
# Uso:
#   scripts/dump-baseline-sanitizado.sh [diretorio-de-saida]
# Saída padrão: ~/ion-eletric-baseline/ (fora do repositório)
set -euo pipefail

SAIDA="${1:-$HOME/ion-eletric-baseline}"
mkdir -p "$SAIDA"
BRUTO="$SAIDA/baseline-bruto.sql"
SANITIZADO="$SAIDA/baseline-sanitizado.sql"

if command -v supabase >/dev/null 2>&1; then
  # Schema apenas (sem --data-only): public + auth/storage para triggers,
  # policies e bucket. Requer `supabase link` feito pelo operador.
  supabase db dump --linked --schema public,auth,storage -f "$BRUTO"
elif [ -n "${DATABASE_URL:-}" ] && command -v pg_dump >/dev/null 2>&1; then
  pg_dump "$DATABASE_URL" --schema-only --no-owner --no-privileges \
    --schema=public --schema=auth --schema=storage -f "$BRUTO"
else
  echo "Instale a CLI do Supabase (e faça supabase link) ou defina DATABASE_URL com pg_dump disponível." >&2
  exit 1
fi

# Sanitização: redige e-mails e UUIDs. É rede de segurança, não revisão —
# confira o arquivo inteiro antes de copiar qualquer coisa para o repo.
sed -E \
  -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/<email-redigido>/g' \
  -e 's/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/<uuid-redigido>/g' \
  "$BRUTO" > "$SANITIZADO"

echo "Bruto (NÃO commitar):      $BRUTO"
echo "Sanitizado (revisar):      $SANITIZADO"
echo "Revise linha a linha (e-mail/UUID/nome/chave) e só então copie para"
echo "supabase/baseline/baseline.sql, testando a restauração em projeto descartável."

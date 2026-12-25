#!/bin/bash
# Assina os Atalhos desta pasta e abre-os na app Atalhos. Corre num Mac com sessão iniciada no iCloud.
# Só lê os .shortcut desta pasta e escreve em "assinados". Uso: bash instalar-no-mac.sh
cd "$(dirname "$0")" || exit 1

if ! command -v shortcuts >/dev/null; then
  echo "Este Mac não tem o comando 'shortcuts' (é preciso macOS 12 ou mais recente)."
  exit 1
fi

mkdir -p assinados
rm -f assinados/*.shortcut
falhas=0
for f in *.shortcut; do
  [ -e "$f" ] || { echo "Não há ficheiros .shortcut nesta pasta."; exit 1; }
  # O comando pode escrever avisos inofensivos: o que conta é ter criado o ficheiro.
  erro=$(shortcuts sign --mode anyone --input "$f" --output "assinados/$f" 2>&1)
  if [ -s "assinados/$f" ]; then
    echo "Assinado: $f"
  else
    echo "FALHOU: $f"
    echo "$erro"
    falhas=$((falhas + 1))
  fi
done

if [ "$falhas" -gt 0 ]; then
  echo "Falharam $falhas. Confirma a internet e a sessão do iCloud, e manda uma captura deste ecrã."
  exit 1
fi

for f in assinados/*.shortcut; do open "$f"; done
echo "Pronto. Na app Atalhos, carrega em Adicionar atalho em cada um."

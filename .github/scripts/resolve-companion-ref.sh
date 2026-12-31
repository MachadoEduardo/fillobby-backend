#!/usr/bin/env bash
# Escolhe a versão do repositório irmão usada na CI, nesta ordem: a informada manualmente,
# a branch de mesmo nome e a main. O nome da branch vem de quem abre o PR: é entrada não
# confiável e só pode chegar aqui por variável de ambiente.
set -euo pipefail

if [[ -n "${MANUAL_REF}" ]]; then
  ref="${MANUAL_REF}"
else
  status=0
  git ls-remote --exit-code --heads "https://github.com/${COMPANION_REPOSITORY}.git" \
    "refs/heads/${BRANCH}" >/dev/null || status=$?

  case "${status}" in
    0) ref="refs/heads/${BRANCH}" ;;
    2) ref="refs/heads/main" ;; # 2 = consulta feita, branch inexistente
    *)
      echo "Falha ao consultar ${COMPANION_REPOSITORY}." >&2
      exit 1
      ;;
  esac
fi

echo "${COMPANION_REPOSITORY}: ${ref}"
echo "ref=${ref}" >>"${GITHUB_OUTPUT}"

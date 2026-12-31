#!/usr/bin/env bash
# Escolhe a versão do repositório irmão usada na CI, nesta ordem: a informada manualmente,
# a branch de mesmo nome e a main. O nome da branch vem de quem abre o PR: é entrada não
# confiável e só pode chegar aqui por variável de ambiente.
set -euo pipefail

url="https://github.com/${COMPANION_REPOSITORY}.git"

# Falha se a branch não contiver a main: ela testaria código antigo ou acusaria um contrato
# diferente sem erro real. Baixa só os commits, sem arquivos.
require_up_to_date_branch() {
  local history status=0
  history="$(mktemp -d)"
  git init --quiet --bare "${history}"
  git -C "${history}" fetch --quiet --no-tags --filter=tree:0 "${url}" \
    "refs/heads/main:refs/heads/main" "refs/heads/${BRANCH}:refs/heads/companion"
  git -C "${history}" merge-base --is-ancestor main companion || status=$?
  rm -rf "${history}"

  if [[ "${status}" -eq 1 ]]; then
    echo "::error::A branch de mesmo nome em ${COMPANION_REPOSITORY} está atrás da main de lá. Se já foi mesclada, apague-a; senão, atualize-a com a main. Depois, use 'Re-run all jobs'."
  fi
  return "${status}"
}

if [[ -n "${MANUAL_REF}" ]]; then
  ref="${MANUAL_REF}"
else
  status=0
  git ls-remote --exit-code --heads "${url}" "refs/heads/${BRANCH}" >/dev/null || status=$?

  case "${status}" in
    0)
      require_up_to_date_branch
      ref="refs/heads/${BRANCH}"
      ;;
    2) ref="refs/heads/main" ;; # 2 = consulta feita, branch inexistente
    *)
      echo "Falha ao consultar ${COMPANION_REPOSITORY}." >&2
      exit 1
      ;;
  esac
fi

echo "${COMPANION_REPOSITORY}: ${ref}"
echo "ref=${ref}" >>"${GITHUB_OUTPUT}"

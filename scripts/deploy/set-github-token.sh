#!/usr/bin/env bash
# Puts the GitHub token for the rebuild/pull-deploy into wp-config.php on the
# server, over SSH. The token is read without echo and sent via stdin, so it
# never shows up on screen, in shell history or in a process list.
#
# Usage: scripts/deploy/set-github-token.sh
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${DEPLOY_ENV:-$DIR/server.env}"
if [ -f "$ENV_FILE" ]; then source "$ENV_FILE"; fi
SSH_USER="${SSH_USER:-trichis.nl_uklftrfne3c}"
SSH_HOST="${SSH_HOST:-trichis.nl}"
SSH_PORT="${SSH_PORT:-22}"
SSH_KEY="${SSH_KEY:-$HOME/code/faab/trichis/deploy-key/trichis_deploy}"
WP_CONFIG="${DOCROOT:-httpdocs}/${WP_SUBDIR:-wp}/wp-config.php"

read -r -s -p "GitHub token (wordt niet getoond): " token; echo
[[ "$token" =~ ^[A-Za-z0-9_]{20,}$ ]] || { echo "Dat lijkt geen GitHub-token (verwacht github_pat_...)."; exit 1; }

printf '%s\n' "$token" | ssh -i "$SSH_KEY" -p "$SSH_PORT" -o IdentitiesOnly=yes "$SSH_USER@$SSH_HOST" "bash -c '
  set -e
  IFS= read -r tok
  f=\"$WP_CONFIG\"
  out=\"\"; found=0
  while IFS= read -r line || [ -n \"\$line\" ]; do
    case \"\$line\" in
      \"define('\''TRICHIS_GITHUB_TOKEN'\''\"*) line=\"define('\''TRICHIS_GITHUB_TOKEN'\'', '\''\$tok'\'');\"; found=1 ;;
    esac
    out+=\"\$line\"\$'\''\n'\''
  done < \"\$f\"
  [ \$found = 1 ] || { echo \"TRICHIS_GITHUB_TOKEN niet gevonden in \$f\"; exit 1; }
  printf \"%s\" \"\$out\" > \"\$f\"
  echo \"Token gezet in \$f\"
'"

echo "Test:"
curl -s -X POST https://www.trichis.nl/wp/wp-json/trichis/v1/pull-deploy; echo

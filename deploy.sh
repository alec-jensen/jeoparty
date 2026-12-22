#!/usr/bin/env bash
# Manual deploy on the server: ./deploy.sh <git-tag> | latest. With no argument it offers the latest tag.
set -euo pipefail

# Stage 1 fetches and checks out the tag, then re-runs the script from that tag (stage 2), which does the deploy.
# Everything is inside a function that is called on the last line: bash reads the whole definition before running
# any of it, so the `git checkout` below can replace this very file without confusing the run that is in progress.
main() {
  TAG="${1:-}"
  cd "$(dirname "$0")"
  [ -f .env ] || { echo "missing .env (copy .env.example)"; exit 1; }

  if [ "${DEPLOY_STAGE:-1}" = "1" ]; then
    git fetch --tags --quiet
    if [ -z "$TAG" ] || [ "$TAG" = "latest" ]; then
      LATEST=$(git tag --sort=-v:refname | head -n 1)
      [ -n "$LATEST" ] || { echo "no tags found (push one first: git push origin <tag>)" >&2; exit 1; }
      if [ -z "$TAG" ]; then
        # No version given: offer the latest tag. Anything but a clear yes (or no terminal) stops here.
        [ -t 0 ] || { echo "usage: ./deploy.sh <git-tag> | latest (no terminal to ask on)" >&2; exit 1; }
        read -r -p "Deploy latest tag ($LATEST)? [y/N] " ANSWER || ANSWER=n
        case "$ANSWER" in
          y | Y | yes | YES) ;;
          *) echo "Not deploying." >&2; exit 1 ;;
        esac
      fi
      TAG="$LATEST"
    fi
    git rev-parse --quiet --verify "refs/tags/$TAG" >/dev/null || { echo "no such tag: $TAG (push it first: git push origin $TAG)" >&2; exit 1; }
    git cat-file -e "refs/tags/$TAG:deploy.sh" 2>/dev/null || { echo "$TAG is older than deploy.sh; pick a newer tag" >&2; exit 1; }
    # What was checked out before, so the rollback instructions can name it.
    export DEPLOY_FROM="$(git rev-parse --short HEAD)"
    git checkout --quiet "refs/tags/$TAG"
    # Run the checked-out release's own copy of this script. `exec` replaces this process, so nothing here continues.
    DEPLOY_STAGE=2 exec bash "$(pwd)/$(basename "$0")" "$TAG"
  fi
  export APP_VERSION="$TAG"

  # A restart drops every phone for a few seconds, so ask before doing that to a game in progress.
  # DEPLOY_OVERRIDE=1 answers yes without asking; DEPLOY_ASK=1 asks even without a terminal (reads stdin).
  running() { docker compose ps --status running --services 2>/dev/null | grep -x "$1" >/dev/null; }
  # Runs SQL from stdin as the app's database user; the password never appears on a command line.
  sql() { docker compose exec -T db sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" mariadb -N -B -u"$MARIADB_USER" "$MARIADB_DATABASE"'; }

  # The database has to be up for the game check and the backup.
  docker compose up -d --wait db

  GAMES=""
  if running app; then
    # Board games that were started in the last 6 hours and not ended. No table yet means no games.
    if echo "SHOW TABLES LIKE 'games'" | sql | grep -x games >/dev/null; then
      GAMES=$(echo "SELECT CONCAT('game ', id) FROM games WHERE status = 'active' AND created_at > NOW() - INTERVAL 6 HOUR" | sql) \
        || { echo "could not check for running games; not deploying" >&2; exit 1; }
    fi
    # Receipts shows past the lobby with someone connected. A version without Receipts has none.
    SHOWS=$(docker compose exec -T app node -e '
      const fs = require("fs"), dir = (process.env.RECEIPTS_DATA_DIR || "/app/data") + "/rooms";
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        if (!f.endsWith(".json")) continue;
        const r = JSON.parse(fs.readFileSync(dir + "/" + f, "utf8"));
        const online = r.players.filter((p) => p.online).length;
        if (r.phase !== "lobby" && r.phase !== "over" && online && Date.now() - r.touchedAt < 6 * 3600000)
          console.log("receipts " + r.code + " (" + online + " connected)");
      }') || { echo "could not check for running Receipts shows; not deploying" >&2; exit 1; }
    GAMES=$(printf '%s\n%s\n' "$GAMES" "$SHOWS" | sed '/^$/d')
  fi
  if [ -n "$GAMES" ]; then
    echo "A game may be in progress:" >&2
    echo "$GAMES" >&2
    if [ "${DEPLOY_OVERRIDE:-}" = "1" ]; then
      echo "DEPLOY_OVERRIDE=1 set: deploying anyway" >&2
    elif [ -t 0 ] || [ -n "${DEPLOY_ASK:-}" ]; then
      read -r -p "Deploy? (y/n) " ANSWER || ANSWER=n
      case "$ANSWER" in
        y | Y | yes | YES) ;;
        *) echo "Not deploying." >&2; exit 1 ;;
      esac
    else
      echo "Not deploying: there is no terminal to ask on. Run it in a terminal, or DEPLOY_OVERRIDE=1 ./deploy.sh $TAG" >&2
      exit 1
    fi
  else
    echo "no game in progress: safe to deploy"
  fi

  docker compose build app

  # Back up before the new version touches anything: it syncs the database schema when it starts.
  # The backups hold account hashes and private stories, so they are readable by this user only.
  mkdir -p backups
  STAMP="pre-deploy-${TAG}-$(date +%Y%m%d-%H%M%S)"
  DUMP="backups/$STAMP.sql"
  FILES="backups/$STAMP-receipts.tgz"
  if ! (umask 077; docker compose exec -T db sh -c 'MYSQL_PWD="$MARIADB_PASSWORD" mariadb-dump --single-transaction --no-tablespaces -u"$MARIADB_USER" "$MARIADB_DATABASE"' > "$DUMP") \
    || ! tail -n 1 "$DUMP" | grep -q 'Dump completed'; then
    rm -f "$DUMP"
    echo "database backup failed (is MARIADB_PASSWORD in .env the one the database was created with?); not deploying" >&2
    exit 1
  fi
  if ! (umask 077; docker compose run --rm --no-deps -T app tar -czf - -C /app/data . > "$FILES") || ! tar -tzf "$FILES" > /dev/null; then
    rm -f "$FILES"
    echo "Receipts backup failed; not deploying" >&2
    exit 1
  fi
  echo "backed up: $DUMP ($(du -h "$DUMP" | cut -f1)) and $FILES"

  rollback_help() {
    echo >&2
    echo "To go back to what was running before (${DEPLOY_FROM:-unknown commit}):" >&2
    echo "  docker compose stop app" >&2
    echo "  docker compose exec -T db sh -c 'MYSQL_PWD=\"\$MARIADB_PASSWORD\" mariadb -u\"\$MARIADB_USER\" \"\$MARIADB_DATABASE\"' < $DUMP" >&2
    echo "  git checkout ${DEPLOY_FROM:-<commit>} && docker compose up -d --build" >&2
    echo "Receipts shows and photos are in $FILES." >&2
  }

  # Remember the deployed version in .env (compose reads it for ${APP_VERSION}), so a plain `docker compose up`
  # after a `down` starts this same image.
  sed -i '/^APP_VERSION=/d' .env
  [ -z "$(tail -c1 .env)" ] || echo >> .env
  echo "APP_VERSION=$TAG" >> .env

  docker compose up -d || { echo "docker compose up failed" >&2; rollback_help; exit 1; }
  echo "waiting for health..."
  # Ask from inside the container. A refused log-in (401) shows the web server and the database both work.
  for _ in $(seq 1 60); do
    if docker compose exec -T app node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'healthcheck@invalid',password:'x'})}).then(r=>process.exit(r.status===401?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
      echo "healthy: $TAG"
      docker compose ps
      exit 0
    fi
    sleep 2
  done
  echo "app did not become healthy; recent logs:" >&2
  docker compose logs --tail=80 app >&2
  rollback_help
  exit 1
}

main "$@"

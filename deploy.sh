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
    git checkout --quiet "refs/tags/$TAG"
    # Run the checked-out release's own copy of this script. `exec` replaces this process, so nothing here continues.
    DEPLOY_STAGE=2 exec bash "$(pwd)/$(basename "$0")" "$TAG"
  fi
  export APP_VERSION="$TAG"

  # A restart drops every phone for a few seconds, so ask before doing that to a game in progress. "In progress" is
  # past the lobby, not finished, someone connected, and touched in the last 6 hours. It asks before the slow build.
  # DEPLOY_OVERRIDE=1 answers yes without asking; DEPLOY_ASK=1 asks even without a terminal (reads stdin).
  if docker compose ps --status running --services 2>/dev/null | grep -x app >/dev/null; then
    GAMES=$(docker compose exec -T app node -e '
      const fs = require("fs"), dir = (process.env.DATA_DIR || "/data") + "/rooms";
      for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        if (!f.endsWith(".json")) continue;
        const r = JSON.parse(fs.readFileSync(dir + "/" + f, "utf8"));
        const online = r.players.filter((p) => p.online).length;
        if (r.phase !== "lobby" && r.phase !== "over" && online && Date.now() - r.touchedAt < 6 * 3600000)
          console.log(r.code + " (" + online + " connected)");
      }') || { echo "could not check for running games; not deploying" >&2; exit 1; }
    if [ -n "$GAMES" ]; then
      echo "A game is being played right now:" >&2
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
  fi

  docker compose build app

  # Back up games and photos first: a release can change what is stored.
  mkdir -p backups
  PREV="$(cat backups/.deployed-version 2>/dev/null || true)"
  DUMP="backups/pre-deploy-${TAG}-$(date +%Y%m%d-%H%M%S).tgz"
  # The backup holds private stories, photos and player tokens: private to this user, and checked before it is trusted.
  if ! (umask 077; docker compose run --rm --no-deps -T app tar -czf - -C /data . > "$DUMP") || ! tar -tzf "$DUMP" > /dev/null; then
    rm -f "$DUMP"
    echo "backup failed; not deploying" >&2
    exit 1
  fi
  echo "games and photos backed up to $DUMP ($(du -h "$DUMP" | cut -f1))"

  rollback_help() {
    echo >&2
    echo "Games and photos were backed up just before this deploy: $DUMP" >&2
    echo "To go back${PREV:+ to $PREV}:" >&2
    echo "  docker compose stop app" >&2
    echo "  docker compose run --rm --no-deps -T app sh -c 'rm -rf /data/* && tar -xzf - -C /data' < $DUMP" >&2
    [ -z "$PREV" ] || echo "  ./deploy.sh $PREV" >&2
  }

  # Remember the deployed version in .env (compose reads it for ${APP_VERSION}), so a plain `docker compose up`
  # after a `down` starts this same image.
  sed -i '/^APP_VERSION=/d' .env
  [ -z "$(tail -c1 .env)" ] || echo >> .env
  echo "APP_VERSION=$TAG" >> .env

  docker compose up -d || { echo "docker compose up failed" >&2; rollback_help; exit 1; }
  echo "waiting for health..."
  # Ask the app itself, from inside its container, so it doesn't matter how the port is published.
  for _ in $(seq 1 60); do
    if OUT=$(docker compose exec -T app node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/config').then(async r=>{if(!r.ok)process.exit(1);console.log(await r.text())}).catch(()=>process.exit(1))" 2>/dev/null); then
      echo "$OUT"
      echo "$TAG" > backups/.deployed-version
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

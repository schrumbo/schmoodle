#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
branch=MOODLE_405_STABLE
export MOODLE_SOURCE="${MOODLE_SOURCE:-$HOME/.cache/schmoodle/moodle-405}"
compose() { docker compose -f "$here/compose.yaml" "$@"; }
php() { compose exec -T -u www-data web php "$@"; }

case "${1:-up}" in
  up)
    [ -d "$MOODLE_SOURCE/admin" ] || git clone --quiet --depth 1 --branch "$branch" https://github.com/moodle/moodle.git "$MOODLE_SOURCE"
    [ -f "$MOODLE_SOURCE/config.php" ] || printf "<?php\nrequire '/var/www/config/config.php';\n" > "$MOODLE_SOURCE/config.php"
    compose up -d --wait
    compose exec -T web chown -R www-data /var/www/moodledata
    php /var/www/html/admin/cli/install_database.php --agree-license --adminpass='Test-1234!' --adminemail=admin@example.org --fullname='Schmoodle Test' --shortname=cdt >/dev/null 2>&1 || php /var/www/html/admin/cli/upgrade.php --non-interactive >/dev/null
    php /var/www/config/seed.php
    for extra in "$here"/seed.d/*.php; do
      [ -f "$extra" ] && "$0" seed "$extra"
    done
    echo "http://localhost:8790  teacher, student1..3  password Test-1234!"
    ;;
  seed)
    web=schmoodle-moodle-web-1
    name=/tmp/$(basename "$2")
    docker cp "$2" "$web:$name"
    docker exec -u www-data "$web" php "$name"
    ;;
  down) compose down ;;
  reset) compose down -v ;;
  *) echo "moodle.sh up | seed <file.php> | down | reset" >&2; exit 2 ;;
esac

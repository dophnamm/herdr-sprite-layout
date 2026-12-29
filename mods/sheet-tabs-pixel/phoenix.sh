#!/bin/sh
root=${2:-${SF_ROOT:-$HOME/Desktop/software-factory}}
dir=${SF_PHOENIX_DIR:-$HOME/.local/share/sf-phoenix}
case $root in "~" | "~/"*) root=$HOME${root#?} ;; esac
case $dir in "~" | "~/"*) dir=$HOME${dir#?} ;; esac
[ -x "$root/scripts/sf-phoenix" ] && [ -e "$dir/venv/sf-pins" ] || exit 3
[ "$1" = status ] && command -v timeout > /dev/null && exec timeout -k 5 50 "$root/scripts/sf-phoenix" status
exec "$root/scripts/sf-phoenix" "$1"

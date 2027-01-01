#!/usr/bin/env bash

prepare_private_audio_config() {
  local audio_dir=$1 socket=$2 cookie client uid target
  uid=$(id -u)
  [[ "$audio_dir" == /* && "$audio_dir" != */../* ]] || return 1
  [[ "$socket" =~ ^/tmp/kinora-pulse-[[:alnum:]]+/native$ ]] || return 1
  [ "${#socket}" -lt 104 ] || return 1
  [ -d "$audio_dir" ] && [ ! -L "$audio_dir" ] && [ -O "$audio_dir" ] || return 1
  [ "$(stat -c '%a:%u' "$audio_dir")" = "700:$uid" ] || return 1

  cookie="$audio_dir/cookie"
  client="$audio_dir/client.conf"
  for target in "$cookie" "$client"; do
    [ ! -e "$target" ] && [ ! -L "$target" ] || return 1
    install -m 600 /dev/null "$target" || return 1
  done
  # Explicitly pre-create at 0600. The runner was observed creating mode 0646
  # from redirection under umask 077, so the consumer correctly rejected it.
  (umask 077; head -c 256 /dev/urandom > "$cookie") || return 1
  (umask 077; printf 'autospawn = no\ndefault-server = unix:%s\ncookie-file = %s\n' "$socket" "$cookie" > "$client") || return 1

  for target in "$cookie" "$client"; do
    [ -f "$target" ] && [ ! -L "$target" ] || return 1
    [ "$(stat -c '%a:%u' "$target")" = "600:$uid" ] || return 1
  done
  [ "$(stat -c '%s' "$cookie")" = 256 ]
}

validate_private_audio_config() {
  local audio_dir=$1 server=$2 supplied_cookie=$3 supplied_client=$4
  local socket socket_dir cookie client uid dir_meta socket_owner cookie_meta client_meta
  uid=$(id -u)
  [[ "$audio_dir" == /* && "$audio_dir" != */../* ]] || return 1
  case "$server" in
    unix:/tmp/kinora-pulse-*/native) ;;
    *) return 1 ;;
  esac
  socket="${server#unix:}"
  socket_dir="${socket%/native}"
  cookie="$audio_dir/cookie"
  client="$audio_dir/client.conf"
  [ "$supplied_cookie" = "$cookie" ] || return 1
  [ "$supplied_client" = "$client" ] || return 1
  [[ "$socket" =~ ^/tmp/kinora-pulse-[[:alnum:]]+/native$ ]] || return 1
  [ "${#socket}" -lt 104 ] || return 1
  [ -d "$audio_dir" ] && [ ! -L "$audio_dir" ] && [ -O "$audio_dir" ] || return 1
  [ -d "$socket_dir" ] && [ ! -L "$socket_dir" ] && [ -O "$socket_dir" ] || return 1
  [ -S "$socket" ] && [ ! -L "$socket" ] || return 1
  dir_meta=$(stat -c '%a:%u' "$socket_dir") || return 1
  socket_owner=$(stat -c '%u' "$socket") || return 1
  cookie_meta=$(stat -c '%a:%u' "$cookie") || return 1
  client_meta=$(stat -c '%a:%u' "$client") || return 1
  [ "$(stat -c '%a:%u' "$audio_dir")" = "700:$uid" ] || return 1
  [ "$dir_meta" = "700:$uid" ] || return 1
  [ "$socket_owner" = "$uid" ] || return 1
  [ "$cookie_meta" = "600:$uid" ] || return 1
  [ "$client_meta" = "600:$uid" ] || return 1
  [ ! -L "$cookie" ] && [ ! -L "$client" ] || return 1
  printf 'autospawn = no\ndefault-server = unix:%s\ncookie-file = %s\n' "$socket" "$cookie" | cmp -s - "$client"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  set -euo pipefail
  action=${1:-}
  shift || true
  case "$action" in
    write) [ "$#" -eq 2 ] && prepare_private_audio_config "$1" "$2" ;;
    validate) [ "$#" -eq 4 ] && validate_private_audio_config "$1" "$2" "$3" "$4" ;;
    *) printf '%s\n' 'Usage: private-audio-config.sh write AUDIO_DIR SOCKET | validate AUDIO_DIR SERVER COOKIE CLIENT' >&2; exit 2 ;;
  esac
fi

#!/bin/bash
# Shared owned Vite lifecycle for disposable native CI. Source under bash with
# strict mode; callers set vite_lifecycle to a fresh evidence path.
# These helpers never inspect/kill an arbitrary Vite process or remove locks.
vite_pid=
vite_group=
vite_start=
proc_start_tick() {
  # /proc stat field 22, after stripping PID and the parenthesized comm.
  awk '{sub(/^.*\) /,""); print $20}' "/proc/$1/stat" 2>/dev/null
}
start_owned_vite() {
  local log=$1 label=$2 row pg sid uid state tick attempt
  test -z "$vite_pid" && test -z "$vite_group" || return 1
  # The same exact project and dev arguments as before, but an independently
  # owned session/process group; never signal a discovered Vite PID.
  printf '%s launching owned Vite\n' "$label" | tee -a "$vite_lifecycle" || return 1
  setsid npm run dev -- --host localhost > "$log" 2>&1 &
  vite_pid=$!
  for ((attempt=0;attempt<30;attempt++)); do
    if row=$(ps -p "$vite_pid" -o pgid=,sid=,uid=,stat= 2>/dev/null); then
      read -r pg sid uid state <<< "$row"
      if [ "$pg" = "$vite_pid" ] && [ "$sid" = "$vite_pid" ] && [ "$uid" = "$(id -u)" ] && [[ "$state" != Z* ]]; then
        tick=$(proc_start_tick "$vite_pid") || return 1
        [[ "$tick" =~ ^[0-9]+$ ]] || return 1
        vite_start=$tick
        vite_group=$pg
        printf '%s pid=%s session=%s startTick=%s owned=verified\n' "$label" "$vite_pid" "$vite_group" "$vite_start" | tee -a "$vite_lifecycle" || return 1
        return 0
      fi
      if [[ "$state" = Z* ]]; then break; fi
    elif ! kill -0 "$vite_pid" 2>/dev/null; then
      break
    fi
    sleep 0.1
  done
  printf '%s owned Vite session was not established; no unqualified group signal\n' "$label" | tee -a "$vite_lifecycle" >&2
  return 1
}
stop_owned_vite() {
  local label=$1 tick attempt members
  [ -n "$vite_pid" ] || return 0
  if [ -z "$vite_group" ] || [ "$vite_group" != "$vite_pid" ] || [ -z "$vite_start" ]; then
    printf '%s refusing to signal unqualified Vite group\n' "$label" | tee -a "$vite_lifecycle" >&2
    return 1
  fi
  members=$(ps -eo pgid=,sid=,uid=) || return 1
  if awk -v p="$vite_group" '$1==p||$2==p {found=1} END{exit !found}' <<< "$members"; then
    # The leader may have exited, but its original private session can still
    # own descendants. If its PID is present it must retain the recorded start
    # identity. Every group AND session member must still belong to the same
    # admitted group, session and UID; refuse a second process group.
    if [ -e "/proc/$vite_pid/stat" ]; then
      tick=$(proc_start_tick "$vite_pid") || return 1
      [ "$tick" = "$vite_start" ] || return 1
    fi
    if ! awk -v p="$vite_group" -v u="$(id -u)" '$1==p||$2==p {found=1;if($1!=p||$2!=p||$3!=u)bad=1} END{exit !(found&&!bad)}' <<< "$members"; then
      printf '%s refusing to signal changed Vite group authority\n' "$label" | tee -a "$vite_lifecycle" >&2
      return 1
    fi
    if ! kill -TERM -- "-$vite_group" 2>/dev/null && kill -0 -- "-$vite_group" 2>/dev/null; then return 1; fi
  elif kill -0 -- "-$vite_group" 2>/dev/null; then
    return 1
  fi
  # A separate bounded shutdown check, not an increase to app readiness.
  # No forced kill, lock-file deletion, --bypass-lock, or host fallback.
  for ((attempt=0;attempt<20;attempt++)); do
    members=$(ps -eo pgid=,sid=,uid=) || return 1
    if ! awk -v p="$vite_group" '$1==p||$2==p {found=1} END{exit !found}' <<< "$members" && ! kill -0 -- "-$vite_group" 2>/dev/null; then
      wait "$vite_pid" 2>/dev/null || true
      printf '%s pid=%s session=%s retired=verified\n' "$label" "$vite_pid" "$vite_group" | tee -a "$vite_lifecycle" || return 1
      vite_pid=; vite_group=; vite_start=
      return 0
    fi
    sleep 0.5
  done
  printf '%s owned Vite group did not retire; no next launch\n' "$label" | tee -a "$vite_lifecycle" >&2
  return 1
}

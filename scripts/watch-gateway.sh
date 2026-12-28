#!/bin/bash
# One launchd interval. Use the deployment lock and health parser, never its build or SHA check.
set -euo pipefail
unset FAUVE_GATEWAY_TOKEN
# shellcheck source=scripts/restart-gateway.sh
source "$(dirname "$0")/restart-gateway.sh"

watch_gateway() {
  load_paths
  load_service
  LOG_FILE="$HOME_DIR/.local/share/fauve/logs/watchdog.log"
  local stamp="$HOME_DIR/.local/share/fauve/$GATEWAY_LABEL.recovery"
  local original current age started
  prepare_work_dir
  if probe_once; then
    return 0
  fi
  if [[ -f "$stamp" ]]; then
    age=$(dir_age_seconds "$stamp")
    if (( age >= 0 && age < 300 )); then
      return 0
    fi
  fi

  # Leave a booted-out service alone. A loaded job with no pid needs starting.
  original=$(job_pid "$GATEWAY_TARGET") || return 0
  # A broken probe installation must never bring down a healthy gateway.
  command -v curl >/dev/null && node -e 'require("fs")' || return 1

  # Let startup, transient stalls, and launchd's own crash recovery finish first.
  sleep 15
  if probe_once; then
    return 0
  fi
  sleep 15
  acquire_lock
  if probe_once; then
    return 0
  fi
  current=$(job_pid "$GATEWAY_TARGET") || return 0
  [[ "$current" == "$original" ]] || return 0

  # Persist the cooldown before kickstart, even if it fails or this check is interrupted.
  touch "$stamp"
  log_line "event=recovery job=$GATEWAY_LABEL old=${original:-none}"
  if ! started=$(kickstart_job "$GATEWAY_TARGET"); then
    log_line "event=health result=down reason=kickstart"
    return 1
  fi
  if wait_until_current --any-build; then
    log_line "event=health result=up new=${started:-unknown}"
    return 0
  fi
  log_line "event=health result=down reason=health"
  return 1
}

watch_gateway

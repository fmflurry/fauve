#!/usr/bin/env bash
unset BASH_ENV
set +x
set -euo pipefail

SCRIPT_SELF=""
SCRIPT_DIR=""
REPO_ROOT=""
BASH_BIN="${BASH:-/bin/bash}"
HOME_DIR=""
LOG_FILE=""
LOCK_DIR=""
WORK_DIR=""
GATEWAY_TOKEN=""
GIT_SHA="unknown"
HEAD_SHA=""
EXPECT_SHA=""
DIST_SHA=""
BUILD="1"
FOREGROUND="0"
STATUS="0"
HEALTH_SHA=""
SEEN_SHA=""
SEEN_UP="0"
DELAY="20"
DRY_RUN="0"
USER_ID=""
NODE_LABEL=""
GATEWAY_LABEL=""
GATEWAY_PORT=""
NODE_TARGET=""
GATEWAY_TARGET=""
HEALTH_URL=""
OLD_PID="none"
NEW_PID="none"
HEALTH_VERSION=""
HELD_LOCK="0"
HEALTH_DEADLINE="45"
HEALTH_INTERVAL="1"
HEALTH_PROBES="30"
CURL_MAX_TIME="3"
HTTP_CODE=""
CONTENT_TYPE=""

HEALTH_JS=$(cat <<'END_HEALTH'
const fs = require('fs');
const raw = fs.readFileSync(process.argv[1], 'utf8');
const mode = process.argv[2];
const status = Number(process.argv[3]);
const type = process.argv[4] || '';
if (/text\/html/i.test(type)) process.exit(1);
if (/<!doctype\b|<html\b/i.test(raw)) process.exit(1);
let data;
try {
  data = JSON.parse(raw);
} catch (error) {
  process.exit(1);
}
if (data === null || typeof data !== 'object' || Array.isArray(data)) process.exit(1);
let version = '-';
if (typeof data.version === 'string' && /^[0-9A-Za-z._+-]{1,40}$/.test(data.version)) {
  version = data.version;
}
let sha = '-';
if (typeof data.sha === 'string' && /^[0-9a-f]{40}$/.test(data.sha)) {
  sha = data.sha;
}
const up = status === 200 && data.ok === true;
if (mode === 'bearer') {
  if (up) {
    process.stdout.write(`${version} ${sha}`);
    process.exit(0);
  }
  process.exit(1);
}
if (up) {
  process.stdout.write(`${version} ${sha}`);
  process.exit(0);
}
// Off the loopback skip, the gateway answers 401 JSON: it is up, but it does not say its sha.
if (status === 401) {
  process.stdout.write('- -');
  process.exit(0);
}
process.exit(1);
END_HEALTH
)

BUILD_INFO_JS=$(cat <<'END_BUILD_INFO'
const fs = require('fs');
let data;
try {
  data = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
} catch (error) {
  process.exit(0);
}
if (data && typeof data.sha === 'string' && /^[0-9a-f]{40}$/.test(data.sha)) {
  process.stdout.write(data.sha);
}
END_BUILD_INFO
)

# shellcheck disable=SC2317,SC2329
cleanup() {
  local status=$?
  local holder=""
  if [[ -n "$WORK_DIR" && -d "$WORK_DIR" ]]; then
    rm -rf "$WORK_DIR"
  fi
  if [[ "$HELD_LOCK" == 1 && -n "$LOCK_DIR" && -d "$LOCK_DIR" ]]; then
    if [[ -f "$LOCK_DIR/pid" ]]; then
      holder=$(cat "$LOCK_DIR/pid" 2>/dev/null || true)
    fi
    if [[ "$holder" == "$$" ]]; then
      rm -rf "$LOCK_DIR"
    fi
  fi
  exit "$status"
}
trap cleanup EXIT

die() {
  printf '%s\n' "$1" >&2
  exit 2
}

is_whole() {
  [[ "$1" =~ ^[0-9]+$ ]]
}

require_whole() {
  local value="$1"
  local max="$2"
  local label="$3"
  if ! is_whole "$value" || [[ "$value" -gt "$max" ]]; then
    die "${label} is out of range"
  fi
}

usage() {
  printf '%s\n' \
    "usage: restart-gateway.sh [--delay seconds] [--no-build] [--foreground] [--dry-run]" \
    "       restart-gateway.sh --status"
}

parse_args() {
  DELAY="20"
  DRY_RUN="0"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --dry-run)
        DRY_RUN="1"
        shift
        ;;
      --no-build)
        BUILD="0"
        shift
        ;;
      --foreground)
        FOREGROUND="1"
        shift
        ;;
      --status)
        STATUS="1"
        shift
        ;;
      --help|-h)
        usage
        exit 0
        ;;
      --delay)
        if [[ $# -lt 2 ]]; then
          die "delay needs a number of seconds"
        fi
        DELAY="$2"
        shift 2
        ;;
      --delay=*)
        DELAY="${1#--delay=}"
        shift
        ;;
      *)
        die "unknown argument"
        ;;
    esac
  done
  require_whole "$DELAY" 300 "delay"
}

reject_bad_token() {
  if [[ "$GATEWAY_TOKEN" == *$'\n'* || "$GATEWAY_TOKEN" == *$'\r'* ]]; then
    die "token is not a single line"
  fi
}

load_paths() {
  local source="${BASH_SOURCE[0]}"
  SCRIPT_DIR=$(cd "$(dirname "$source")" && pwd)
  SCRIPT_SELF="${SCRIPT_DIR}/$(basename "$source")"
  REPO_ROOT="${FAUVE_RESTART_REPO:-}"
  if [[ -z "$REPO_ROOT" ]]; then
    REPO_ROOT="${SCRIPT_DIR}/.."
  fi
  if [[ "$REPO_ROOT" == *$'\n'* || ! -d "$REPO_ROOT" ]]; then
    die "repository path is invalid"
  fi
  REPO_ROOT=$(cd "$REPO_ROOT" && pwd)
  HOME_DIR="${HOME:-}"
  if [[ -z "$HOME_DIR" ]]; then
    die "HOME is unset"
  fi
  LOG_FILE="${FAUVE_RESTART_LOG:-${HOME_DIR}/.local/share/fauve/logs/restart.log}"
  LOCK_DIR="${FAUVE_RESTART_LOCK_DIR:-${HOME_DIR}/.local/share/fauve/restart.lock.d}"
  if [[ "$LOG_FILE" == *$'\n'* || "$LOCK_DIR" == *$'\n'* ]]; then
    die "path is invalid"
  fi
}

load_service() {
  USER_ID=$(id -u)
  NODE_LABEL="${FAUVE_RESTART_NODE_LABEL:-com.fauve.fauve-node}"
  GATEWAY_LABEL="${FAUVE_RESTART_GATEWAY_LABEL:-com.fauve.fauve-gateway}"
  GATEWAY_PORT="${FAUVE_GATEWAY_PORT:-${FAUVE_PORT:-4937}}"
  HEALTH_DEADLINE="${FAUVE_RESTART_HEALTH_DEADLINE:-45}"
  HEALTH_INTERVAL="${FAUVE_RESTART_HEALTH_INTERVAL:-1}"
  HEALTH_PROBES="${FAUVE_RESTART_HEALTH_PROBES:-30}"
  CURL_MAX_TIME="${FAUVE_RESTART_CURL_MAX_TIME:-3}"
  if ! is_whole "$USER_ID"; then
    die "could not read the user id"
  fi
  if [[ ! "$NODE_LABEL" =~ ^[A-Za-z0-9._-]+$ ]]; then
    die "node label is invalid"
  fi
  if [[ ! "$GATEWAY_LABEL" =~ ^[A-Za-z0-9._-]+$ ]]; then
    die "gateway label is invalid"
  fi
  require_whole "$GATEWAY_PORT" 65535 "port"
  if [[ "$GATEWAY_PORT" -lt 1 ]]; then
    die "port is out of range"
  fi
  require_whole "$HEALTH_DEADLINE" 180 "health deadline"
  if [[ "$HEALTH_DEADLINE" -lt 1 ]]; then
    die "health deadline is out of range"
  fi
  require_whole "$HEALTH_INTERVAL" 30 "health interval"
  require_whole "$HEALTH_PROBES" 60 "health probes"
  if [[ "$HEALTH_PROBES" -lt 1 ]]; then
    die "health probes is out of range"
  fi
  require_whole "$CURL_MAX_TIME" 30 "curl timeout"
  if [[ "$CURL_MAX_TIME" -lt 1 ]]; then
    die "curl timeout is out of range"
  fi
  NODE_TARGET="gui/${USER_ID}/${NODE_LABEL}"
  GATEWAY_TARGET="gui/${USER_ID}/${GATEWAY_LABEL}"
  HEALTH_URL="http://127.0.0.1:${GATEWAY_PORT}/health"
}

is_sha() {
  [[ "$1" =~ ^[0-9a-f]{40}$ ]]
}

load_sha() {
  local sha=""
  if command -v git >/dev/null 2>&1; then
    if sha=$(without_token git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null); then
      if is_sha "$sha"; then
        HEAD_SHA="$sha"
        GIT_SHA="$sha"
      fi
    fi
  fi
}

load_expected_sha() {
  local inherited="${FAUVE_RESTART_EXPECT_SHA:-}"
  if [[ "${FAUVE_RESTART_CHILD:-}" == 1 ]] && is_sha "$inherited"; then
    EXPECT_SHA="$inherited"
  else
    EXPECT_SHA="$HEAD_SHA"
  fi
  if [[ -n "$EXPECT_SHA" ]]; then
    GIT_SHA="$EXPECT_SHA"
  fi
}

log_line() {
  local message="$1"
  local now=""
  local line=""
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  line=$(printf '%s sha=%s %s' "$now" "$GIT_SHA" "$message")
  mkdir -p "$(dirname "$LOG_FILE")"
  printf '%s\n' "$line" >>"$LOG_FILE"
}

dry_run() {
  local auth="open"
  if [[ -n "$GATEWAY_TOKEN" ]]; then
    auth="bearer"
  fi
  if [[ "$BUILD" == 1 ]]; then
    printf 'dry-run: build @fauve/gateway at %s\n' "${HEAD_SHA:-unknown}"
  fi
  printf 'dry-run: refuse unless %s names %s\n' "$(dist_info_path)" "${HEAD_SHA:-unknown}"
  printf 'dry-run: delay=%s\n' "$DELAY"
  printf 'dry-run: kickstart %s\n' "$NODE_TARGET"
  printf 'dry-run: kickstart %s\n' "$GATEWAY_TARGET"
  printf 'dry-run: GET %s auth=%s until sha=%s\n' "$HEALTH_URL" "$auth" "${HEAD_SHA:-unknown}"
  printf 'dry-run: log %s\n' "$LOG_FILE"
  printf 'dry-run: one-shot, no launchctl submit, no relaunch\n'
}

start_detached() {
  local child=""
  mkdir -p "$(dirname "$LOG_FILE")"
  set -m
  if command -v setsid >/dev/null 2>&1; then
    setsid nohup env FAUVE_RESTART_CHILD=1 FAUVE_RESTART_EXPECT_SHA="$EXPECT_SHA" \
      "$BASH_BIN" "$SCRIPT_SELF" "$@" \
      >>"$LOG_FILE" 2>&1 </dev/null &
    child=$!
  elif command -v perl >/dev/null 2>&1; then
    nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die $!' -- \
      env FAUVE_RESTART_CHILD=1 FAUVE_RESTART_EXPECT_SHA="$EXPECT_SHA" \
      "$BASH_BIN" "$SCRIPT_SELF" "$@" \
      >>"$LOG_FILE" 2>&1 </dev/null &
    child=$!
  else
    nohup env FAUVE_RESTART_CHILD=1 FAUVE_RESTART_EXPECT_SHA="$EXPECT_SHA" \
      "$BASH_BIN" "$SCRIPT_SELF" "$@" \
      >>"$LOG_FILE" 2>&1 </dev/null &
    child=$!
  fi
  disown || true
  set +m
  log_line "event=scheduled delay=${DELAY} child=${child}"
  printf 'scheduled restart in %ss; it must come up on %s\n' "$DELAY" "$EXPECT_SHA"
  printf 'check it with: bash %s --status\n' "$SCRIPT_SELF"
  exit 0
}

dir_age_seconds() {
  local modified=""
  if [[ "$(uname -s)" == "Darwin" ]]; then
    modified=$(stat -f %m "$1" 2>/dev/null || true)
  else
    modified=$(stat -c %Y "$1" 2>/dev/null || true)
  fi
  if ! is_whole "$modified"; then
    printf '%s' "999999"
    return 0
  fi
  printf '%s' "$(( $(date +%s) - modified ))"
}

skip_locked() {
  local holder="$1"
  if ! is_whole "$holder"; then
    holder="unknown"
  fi
  log_line "event=skip lock=held pid=${holder}"
  exit 0
}

take_lock_dir() {
  mkdir -p "$(dirname "$LOCK_DIR")"
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' "$$" >"$LOCK_DIR/pid"
    HELD_LOCK="1"
    return 0
  fi
  return 1
}

acquire_lock() {
  local holder=""
  local age=""
  local tries=0
  while [[ "$tries" -lt 2 ]]; do
    if take_lock_dir; then
      return 0
    fi
    holder=""
    if [[ -f "$LOCK_DIR/pid" ]]; then
      holder=$(cat "$LOCK_DIR/pid" 2>/dev/null || true)
    fi
    if is_whole "$holder" && kill -0 "$holder" 2>/dev/null; then
      skip_locked "$holder"
    fi
    age=$(dir_age_seconds "$LOCK_DIR")
    if [[ -z "$holder" && "$age" -lt 10 ]]; then
      skip_locked "starting"
    fi
    rm -rf "$LOCK_DIR"
    tries=$((tries + 1))
  done
  skip_locked "unknown"
}

prepare_work_dir() {
  WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/fauve-restart.XXXXXX")
}

without_token() {
  env -u FAUVE_GATEWAY_TOKEN "$@"
}

job_pid() {
  local printed=""
  printed=$(without_token launchctl print "$1" 2>/dev/null) || return 1
  printf '%s\n' "$printed" | awk '$1 == "pid" && $2 == "=" { print $3; exit }'
}

owns_gateway() {
  local job="$1"
  local caller="$2"
  local depth=0
  is_whole "$job" && [[ "$job" -gt 1 ]] || return 1
  while is_whole "$caller" && [[ "$caller" -gt 1 && "$depth" -lt 8 ]]; do
    if [[ "$job" == "$caller" ]]; then
      return 0
    fi
    caller=$(without_token ps -p "$caller" -o ppid= 2>/dev/null | tr -d ' ' || true)
    depth=$((depth + 1))
  done
  return 1
}

select_service() {
  local caller="${FAUVE_RESTART_CALLER_PID:-}"
  local wizard="gui/${USER_ID}/com.fauve.gateway"
  local pid=""
  if [[ -z "$caller" ]]; then
    return
  fi
  is_whole "$caller" || die "invalid gateway pid"
  if [[ "$(uname -s)" == Linux ]]; then
    pid=$(without_token systemctl --user show fauve-gateway.service --property=MainPID --value 2>/dev/null || true)
    [[ "$pid" == "$caller" ]] || refuse "down" "service_not_found" ""
    without_token systemctl --user --no-block restart fauve-gateway.service || refuse "down" "restart_failed" ""
    exit 0
  fi
  if [[ -z "${FAUVE_RESTART_GATEWAY_LABEL:-}" && "$(job_pid "$wizard")" == "$caller" ]]; then
    export FAUVE_RESTART_GATEWAY_LABEL=com.fauve.gateway
    GATEWAY_LABEL=com.fauve.gateway
    GATEWAY_TARGET="$wizard"
  elif ! owns_gateway "$(job_pid "$GATEWAY_TARGET")" "$caller"; then
    refuse "down" "service_not_found" ""
  fi
}

read_old_pid() {
  OLD_PID=$(job_pid "$GATEWAY_TARGET" || true)
  if ! is_whole "$OLD_PID"; then
    OLD_PID="none"
  fi
}

kickstart_job() {
  local target="$1"
  without_token launchctl kickstart -k -p "$target" 2>"$WORK_DIR/launch.err"
}

restart_jobs() {
  local started=""
  if [[ "$GATEWAY_LABEL" != com.fauve.gateway ]] && ! kickstart_job "$NODE_TARGET" >/dev/null; then
    finish_down "node"
  fi
  if ! started=$(kickstart_job "$GATEWAY_TARGET"); then
    finish_down "gateway"
  fi
  NEW_PID=$(printf '%s' "$started" | tr -cd '0-9')
}

pids_changed() {
  if ! is_whole "$NEW_PID"; then
    return 1
  fi
  [[ "$NEW_PID" != "$OLD_PID" ]]
}

invoke_curl() {
  local body="$WORK_DIR/body"
  local meta="$WORK_DIR/meta"
  local status=0
  local -a args=()
  : >"$body"
  args=(
    -q --noproxy '*' --proto '=http' --max-redirs 0
    --silent --show-error
    --connect-timeout "$CURL_MAX_TIME"
    --max-time "$CURL_MAX_TIME"
    --output "$body"
    --write-out '%{http_code}\n%{content_type}'
    --url "$HEALTH_URL"
  )
  if [[ -n "$GATEWAY_TOKEN" ]]; then
    printf 'Authorization: Bearer %s\r\n' "$GATEWAY_TOKEN" \
      | without_token curl "${args[@]}" -H @- >"$meta" 2>"$WORK_DIR/curl.err" || status=$?
  else
    without_token curl "${args[@]}" >"$meta" 2>"$WORK_DIR/curl.err" || status=$?
  fi
  return "$status"
}

read_health() {
  local mode="open"
  local answer=""
  local version=""
  local sha=""
  HTTP_CODE=$(sed -n '1p' "$WORK_DIR/meta" | tr -cd '0-9')
  CONTENT_TYPE=$(sed -n '2p' "$WORK_DIR/meta" || true)
  if [[ -n "$GATEWAY_TOKEN" ]]; then
    mode="bearer"
  fi
  if ! answer=$(without_token node -e "$HEALTH_JS" "$WORK_DIR/body" "$mode" "$HTTP_CODE" "$CONTENT_TYPE"); then
    return 1
  fi
  version="${answer%% *}"
  sha="${answer#* }"
  HEALTH_VERSION="$version"
  HEALTH_SHA=""
  if is_sha "$sha"; then
    HEALTH_SHA="$sha"
  fi
}

probe_once() {
  if ! invoke_curl; then
    return 1
  fi
  if ! read_health; then
    return 1
  fi
  return 0
}

wait_until_current() {
  local attempt=0
  local start=$SECONDS
  HEALTH_VERSION=""
  SEEN_UP="0"
  SEEN_SHA=""
  while [[ "$attempt" -lt "$HEALTH_PROBES" ]]; do
    if probe_once; then
      if [[ "${1:-}" == --any-build || "$HEALTH_SHA" == "$EXPECT_SHA" ]]; then
        return 0
      fi
      SEEN_UP="1"
      SEEN_SHA="$HEALTH_SHA"
    fi
    attempt=$((attempt + 1))
    if [[ $((SECONDS - start)) -ge "$HEALTH_DEADLINE" ]]; then
      return 1
    fi
    if [[ "$attempt" -lt "$HEALTH_PROBES" && "$HEALTH_INTERVAL" != 0 ]]; then
      sleep "$HEALTH_INTERVAL"
    fi
  done
  return 1
}

finish_down() {
  local reason="$1"
  log_line "event=health result=down reason=${reason} old=${OLD_PID} new=${NEW_PID}"
  printf 'gateway is down: %s (see %s)\n' "$reason" "$LOG_FILE" >&2
  exit 1
}

finish_stale() {
  local running="${SEEN_SHA:-none}"
  local reason="sha_mismatch"
  if [[ -z "$SEEN_SHA" ]]; then
    reason="no_sha"
  fi
  log_line "event=health result=stale reason=${reason} running=${running} old=${OLD_PID} new=${NEW_PID}"
  printf 'gateway is up but runs %s, not %s (see %s)\n' "$running" "$EXPECT_SHA" "$LOG_FILE" >&2
  exit 1
}

finish_up() {
  local version="${HEALTH_VERSION:-}"
  if [[ -z "$version" ]]; then
    version="-"
  fi
  log_line "event=health result=up version=${version} running=${HEALTH_SHA} old=${OLD_PID} new=${NEW_PID}"
  printf 'gateway is up on %s\n' "$HEALTH_SHA"
  exit 0
}

dist_info_path() {
  printf '%s' "${REPO_ROOT}/apps/gateway/dist/build-info.json"
}

read_dist_sha() {
  DIST_SHA=""
  local sha=""
  sha=$(without_token node -e "$BUILD_INFO_JS" "$(dist_info_path)" 2>/dev/null || true)
  if is_sha "$sha"; then
    DIST_SHA="$sha"
  fi
}

refuse() {
  local result="$1"
  local reason="$2"
  local detail="$3"
  log_line "event=build result=${result} reason=${reason}${detail:+ ${detail}}"
  printf 'refusing to restart: %s%s\n' "$reason" "${detail:+ (${detail})}" >&2
  exit 1
}

build_gateway() {
  if ! command -v pnpm >/dev/null 2>&1; then
    refuse "down" "pnpm_missing" ""
  fi
  printf 'building @fauve/gateway at %s\n' "$HEAD_SHA"
  if ! (cd "$REPO_ROOT" && without_token pnpm --filter @fauve/gateway build) >&2; then
    refuse "down" "build_failed" ""
  fi
}

prepare_dist() {
  if [[ -z "$HEAD_SHA" ]]; then
    refuse "stale" "no_head" ""
  fi
  if [[ "$BUILD" == 1 ]]; then
    build_gateway
  fi
  read_dist_sha
  if [[ "$DIST_SHA" != "$HEAD_SHA" ]]; then
    refuse "stale" "dist_older_than_head" "dist=${DIST_SHA:-none}"
  fi
}

print_status() {
  local last=""
  if [[ -f "$LOG_FILE" ]]; then
    last=$(grep -E ' event=(scheduled|health|build|skip) ' "$LOG_FILE" | tail -n 1 || true)
  fi
  if [[ -z "$last" ]]; then
    printf 'no restart recorded in %s\n' "$LOG_FILE"
    exit 1
  fi
  printf '%s\n' "$last"
  if [[ "$last" == *" event=scheduled "* ]]; then
    printf 'pending: the restart has not finished; run --status again shortly\n'
    exit 3
  fi
  if [[ "$last" == *" event=health result=up "* && -n "$HEAD_SHA" \
    && "$last" == *" sha=${HEAD_SHA} "* && "$last" == *" running=${HEAD_SHA} "* ]]; then
    printf 'up on HEAD %s\n' "$HEAD_SHA"
    exit 0
  fi
  if [[ "$last" == *" event=health result=up "* ]]; then
    printf 'up, but not on HEAD %s: run the restart again\n' "${HEAD_SHA:-unknown}"
  fi
  exit 1
}

run_restart() {
  acquire_lock
  prepare_work_dir
  if [[ "$DELAY" != 0 ]]; then
    sleep "$DELAY"
  fi
  read_old_pid
  restart_jobs
  if ! pids_changed; then
    finish_down "pid"
  fi
  if wait_until_current; then
    finish_up
  fi
  if [[ "$SEEN_UP" == 1 ]]; then
    finish_stale
  fi
  finish_down "health"
}

main() {
  parse_args "$@"
  load_paths
  load_service
  load_sha
  if [[ "$STATUS" == 1 ]]; then
    print_status
  fi
  load_expected_sha
  GATEWAY_TOKEN="${FAUVE_GATEWAY_TOKEN:-}"
  reject_bad_token
  if [[ "$DRY_RUN" == 1 ]]; then
    dry_run
    exit 0
  fi
  if [[ "${FAUVE_RESTART_FOREGROUND:-}" == 1 ]]; then
    FOREGROUND="1"
  fi
  if [[ "${FAUVE_RESTART_CHILD:-}" != 1 ]]; then
    prepare_dist
    select_service
    if [[ "$FOREGROUND" != 1 ]]; then
      start_detached "$@"
    fi
  fi
  unset FAUVE_GATEWAY_TOKEN
  run_restart
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi

#!/usr/bin/env bash
set -euo pipefail

# Start a local CUPS ippeveprinter (from cups-ipp-utils) on 127.0.0.1 with an
# ephemeral port and a throwaway spool directory inside the repo's ignored tmp/
# directory, wait until it answers IPP requests, and print its IPP URL.
#
# Usage:
#   # Start in the background, print URL, stop later:
#   IPP_REFERENCE_URL="$(./scripts/reference-printer.sh)"
#   export IPP_REFERENCE_URL
#   node --test test/reference-printer.test.js
#   ./scripts/reference-printer.sh stop
#
#   # Or wrap a command with automatic cleanup:
#   ./scripts/reference-printer.sh -- node --test test/reference-printer.test.js
#
# Environment:
#   IPP_REFERENCE_TMP_DIR  Override the spool/state root directory (default:
#                          <repo-root>/tmp). Relative paths resolve against
#                          the repository root so start and stop agree across
#                          working directories.

SCRIPT_DIR="$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(cd -P -- "$SCRIPT_DIR/.." && pwd -P)"
RAW_TMP_ROOT="${IPP_REFERENCE_TMP_DIR:-$REPO_ROOT/tmp}"
case "$RAW_TMP_ROOT" in
  /*) ;;
  *) RAW_TMP_ROOT="$REPO_ROOT/$RAW_TMP_ROOT" ;;
esac
if [ -d "$RAW_TMP_ROOT" ]; then
  TMP_ROOT="$(cd -P -- "$RAW_TMP_ROOT" && pwd -P)"
else
  TMP_ROOT="$RAW_TMP_ROOT"
fi
if [ "$TMP_ROOT" = "/" ]; then
  echo "reference-printer.sh: refusing to use / as IPP_REFERENCE_TMP_DIR" >&2
  exit 1
fi
STATE_FILE="$TMP_ROOT/reference-printer.state"

find_ippeveprinter() {
  if command -v ippeveprinter >/dev/null 2>&1; then
    command -v ippeveprinter
    return 0
  fi
  for candidate in \
    /usr/sbin/ippeveprinter \
    /sbin/ippeveprinter \
    /usr/local/sbin/ippeveprinter \
    /opt/homebrew/sbin/ippeveprinter
  do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

is_valid_spool_dir() {
  local spool="${1:-}"
  if [ -z "$spool" ]; then
    return 1
  fi
  case "$spool" in
    /*) ;;
    *) return 1 ;;
  esac
  case "$spool" in
    ..|../*|*/..|*/../*) return 1 ;;
    */|*/.|*/./*|*//*) return 1 ;;
  esac
  if [ -L "$spool" ]; then
    return 1
  fi
  local parent base canonical_root
  parent="$(dirname -- "$spool")"
  base="$(basename -- "$spool")"
  if [ -d "$parent" ]; then
    parent="$(cd -P -- "$parent" && pwd -P)"
  fi
  if [ -d "$TMP_ROOT" ]; then
    canonical_root="$(cd -P -- "$TMP_ROOT" && pwd -P)"
  else
    canonical_root="$TMP_ROOT"
  fi
  if [ "$parent" != "$canonical_root" ]; then
    return 1
  fi
  case "$base" in
    ippeveprinter.*) return 0 ;;
    *) return 1 ;;
  esac
}

remove_spool_under_root() {
  local spool="${1:-}"
  if ! is_valid_spool_dir "$spool"; then
    return 1
  fi
  local canonical_root base target
  if [ ! -d "$TMP_ROOT" ]; then
    return 0
  fi
  canonical_root="$(cd -P -- "$TMP_ROOT" && pwd -P)"
  base="$(basename -- "$spool")"
  case "$base" in
    ippeveprinter.?*) ;;
    *) return 1 ;;
  esac
  target="$canonical_root/$base"
  if [ ! -L "$target" ] && [ -d "$target" ]; then
    rm -rf -- "$target"
  fi
}

read_pid_cmdline() {
  local pid="${1:-}"
  if [ -r "/proc/$pid/cmdline" ]; then
    tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true
    return 0
  fi
  ps -ww -p "$pid" -o args= 2>/dev/null || true
}

is_matching_printer_pid() {
  local pid="${1:-}"
  local spool="${2:-}"
  if [ -z "$pid" ] || [ -z "$spool" ]; then
    return 1
  fi
  case "$pid" in
    *[!0-9]*) return 1 ;;
  esac
  if ! kill -0 "$pid" 2>/dev/null; then
    return 1
  fi
  local cmdline canonical_spool=""
  cmdline="$(read_pid_cmdline "$pid")"
  case "$cmdline" in
    *ippeveprinter*) ;;
    *) return 1 ;;
  esac
  if [ -d "$spool" ]; then
    canonical_spool="$(cd -P -- "$spool" && pwd -P)"
  fi
  case " $cmdline " in
    *" $spool "*) return 0 ;;
  esac
  if [ -n "$canonical_spool" ]; then
    case " $cmdline " in
      *" $canonical_spool "*) return 0 ;;
    esac
  fi
  return 1
}

kill_verified_pid() {
  local pid="${1:-}"
  local spool="${2:-}"
  if ! is_matching_printer_pid "$pid" "$spool"; then
    return 1
  fi
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 30); do
    if ! kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
    sleep 0.1
  done
  if is_matching_printer_pid "$pid" "$spool"; then
    kill -9 "$pid" 2>/dev/null || true
  fi
  return 0
}

stop_instance() {
  local pid="${1:-}"
  local spool="${2:-}"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 30); do
      if ! kill -0 "$pid" 2>/dev/null; then
        break
      fi
      sleep 0.1
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
    wait "$pid" 2>/dev/null || true
  fi
  if is_valid_spool_dir "$spool" && [ -d "$spool" ]; then
    remove_spool_under_root "$spool" || true
  fi
}

cmd_stop() {
  local caller="${1:-stop}"
  local check_only="${2:-}"
  if [ ! -f "$STATE_FILE" ]; then
    return 0
  fi
  local pid=""
  local spool=""
  while IFS='=' read -r key val; do
    case "$key" in
      PID) pid="$val" ;;
      SPOOL_DIR) spool="$val" ;;
    esac
  done < "$STATE_FILE"

  local pid_alive=0
  if [ -n "$pid" ]; then
    case "$pid" in
      *[!0-9]*) ;;
      *)
        if kill -0 "$pid" 2>/dev/null; then
          pid_alive=1
        fi
        ;;
    esac
  fi

  if [ "$check_only" = "check" ] && [ "$pid_alive" -eq 0 ]; then
    return 0
  fi

  if [ "$pid_alive" -eq 0 ]; then
    if is_valid_spool_dir "$spool" && [ -d "$spool" ]; then
      remove_spool_under_root "$spool" || true
    fi
    rm -f "$STATE_FILE"
    return 0
  fi

  if ! is_valid_spool_dir "$spool" || ! is_matching_printer_pid "$pid" "$spool"; then
    if [ "$caller" = "start" ]; then
      echo "reference-printer.sh: refusing to start: $STATE_FILE names live PID $pid, which is not this printer; delete the file if no reference printer is running" >&2
    else
      echo "reference-printer.sh: refusing to stop; PID $pid in $STATE_FILE does not match ippeveprinter for $spool" >&2
    fi
    return 1
  fi

  if [ "$check_only" = "check" ]; then
    return 0
  fi

  kill_verified_pid "$pid" "$spool" || true
  if is_valid_spool_dir "$spool" && [ -d "$spool" ]; then
    remove_spool_under_root "$spool" || true
  fi
  rm -f "$STATE_FILE"
}

pick_free_port() {
  node -e '
    const net = require("node:net");
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => console.log(port));
    });
  '
}

wait_for_printer() {
  local pid="$1"
  local http_url="$2"
  local ipp_url="$3"
  local log_file="$4"

  DEFER_SIGNALS=1
  if [ -z "$PENDING_SIGNAL" ]; then
    node -e '
    const [pidStr, httpUrl, ippUrl] = process.argv.slice(1);
    const pid = Number(pidStr);
    const enc = new TextEncoder();

    function buildGetPrinterAttrs(uri) {
      const attrs = [
        [0x47, "attributes-charset", "utf-8"],
        [0x48, "attributes-natural-language", "en-us"],
        [0x45, "printer-uri", uri],
        [0x44, "requested-attributes", "printer-state"],
      ];
      const parts = [Uint8Array.from([2, 0, 0, 0x0b, 0, 0, 0, 1, 0x01])];
      for (const [tag, name, val] of attrs) {
        const nb = enc.encode(name);
        const vb = enc.encode(val);
        const rec = new Uint8Array(1 + 2 + nb.length + 2 + vb.length);
        const dv = new DataView(rec.buffer);
        rec[0] = tag;
        dv.setUint16(1, nb.length, false);
        rec.set(nb, 3);
        dv.setUint16(3 + nb.length, vb.length, false);
        rec.set(vb, 5 + nb.length);
        parts.push(rec);
      }
      parts.push(Uint8Array.from([0x03]));
      const total = parts.reduce((n, p) => n + p.length, 0);
      const out = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        out.set(p, off);
        off += p.length;
      }
      return out;
    }

    const body = buildGetPrinterAttrs(ippUrl);
    const deadline = Date.now() + 10000;

    async function poll() {
      while (Date.now() < deadline) {
        try {
          process.kill(pid, 0);
        } catch {
          process.exit(2);
        }
        try {
          const res = await fetch(httpUrl, {
            method: "POST",
            headers: { "Content-Type": "application/ipp" },
            body,
            signal: AbortSignal.timeout(1000),
          });
          if (res.status === 200) {
            const buf = new Uint8Array(await res.arrayBuffer());
            if (buf.length >= 8 && buf[2] === 0 && buf[3] === 0) {
              process.exit(0);
            }
          }
        } catch {
          // Server not listening yet
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      process.exit(1);
    }
    poll();
  ' "$pid" "$http_url" "$ipp_url" </dev/null >/dev/null &
    WAIT_PID=$!
  fi
  flush_pending_signal
  local wait_rc=0
  wait "$WAIT_PID" || wait_rc=$?
  WAIT_PID=""

  if [ "$wait_rc" -ne 0 ]; then
    echo "reference-printer.sh: ippeveprinter failed to become ready at $ipp_url" >&2
    if [ -f "$log_file" ]; then
      cat "$log_file" >&2
    fi
    return 1
  fi
}

MODE="start"
if [ "${1:-}" = "stop" ]; then
  cmd_stop
  exit 0
elif [ "${1:-}" = "--" ]; then
  MODE="run"
  shift
elif [ "${1:-}" = "run" ]; then
  MODE="run"
  shift
  if [ "${1:-}" = "--" ]; then
    shift
  fi
elif [ "${1:-}" = "start" ]; then
  MODE="start"
  shift
elif [ "$#" -gt 0 ]; then
  echo "Usage: $0 [start | stop | -- <command...>]" >&2
  exit 2
fi

if [ "$MODE" = "run" ] && [ "$#" -eq 0 ]; then
  echo "Usage: $0 -- <command...>" >&2
  exit 2
fi

if [ "$MODE" = "start" ] && [ -f "$STATE_FILE" ]; then
  cmd_stop start check
fi

IPPEVEPRINTER="$(find_ippeveprinter || true)"
if [ -z "$IPPEVEPRINTER" ]; then
  echo "reference-printer.sh: ippeveprinter not found. Install cups-ipp-utils (e.g. sudo apt-get install -y cups-ipp-utils)." >&2
  exit 1
fi

if [ "$MODE" = "start" ] && [ -f "$STATE_FILE" ]; then
  cmd_stop start
fi

PORT="$(pick_free_port)"
IPP_URL="ipp://127.0.0.1:${PORT}/ipp/print"
HTTP_URL="http://127.0.0.1:${PORT}/ipp/print"

mkdir -p "$TMP_ROOT"
TMP_ROOT="$(cd -P -- "$TMP_ROOT" && pwd -P)"
if [ "$TMP_ROOT" = "/" ]; then
  echo "reference-printer.sh: refusing to use / as IPP_REFERENCE_TMP_DIR" >&2
  exit 1
fi
STATE_FILE="$TMP_ROOT/reference-printer.state"
SPOOL_DIR=""
PRINTER_PID=""
WAIT_PID=""
CMD_PID=""
CMD_PGID=""
TMP_STATE=""
CLEANUP_ACTIVE=1
DEFER_SIGNALS=0
PENDING_SIGNAL=""
EXIT_SIGNAL=""

stop_command_group() {
  local pgid="${1:-}"
  local pid="${2:-}"
  local sig="${3:-TERM}"
  if [ -n "$pgid" ] && [ "$pgid" != "$$" ]; then
    if kill -0 -- "-$pgid" 2>/dev/null; then
      kill "-$sig" -- "-$pgid" 2>/dev/null || true
      for _ in $(seq 1 15); do
        if ! kill -0 -- "-$pgid" 2>/dev/null; then
          break
        fi
        sleep 0.1
      done
      if [ "$sig" != "TERM" ] && kill -0 -- "-$pgid" 2>/dev/null; then
        kill -TERM -- "-$pgid" 2>/dev/null || true
        for _ in $(seq 1 15); do
          if ! kill -0 -- "-$pgid" 2>/dev/null; then
            break
          fi
          sleep 0.1
        done
      fi
      if kill -0 -- "-$pgid" 2>/dev/null; then
        kill -9 -- "-$pgid" 2>/dev/null || true
      fi
    fi
  elif [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "-$sig" "$pid" 2>/dev/null || true
  fi
  if [ -n "$pid" ]; then
    wait "$pid" 2>/dev/null || true
  fi
}

cleanup_on_exit() {
  if [ "$CLEANUP_ACTIVE" -eq 0 ]; then
    return 0
  fi
  CLEANUP_ACTIVE=0
  trap '' INT TERM
  if [ -n "$WAIT_PID" ] && kill -0 "$WAIT_PID" 2>/dev/null; then
    kill "$WAIT_PID" 2>/dev/null || true
    wait "$WAIT_PID" 2>/dev/null || true
  fi
  if [ -n "$CMD_PGID" ] || [ -n "$CMD_PID" ]; then
    stop_command_group "$CMD_PGID" "$CMD_PID" "${EXIT_SIGNAL:-TERM}"
  fi
  if [ -n "$TMP_STATE" ] && [ -f "$TMP_STATE" ]; then
    rm -f "$TMP_STATE"
  fi
  if [ -z "$PRINTER_PID" ] && [ -n "${!:-}" ] && is_matching_printer_pid "${!:-}" "$SPOOL_DIR"; then
    PRINTER_PID="$!"
  fi
  stop_instance "$PRINTER_PID" "$SPOOL_DIR"
}

handle_signal() {
  local sig="$1"
  if [ "$DEFER_SIGNALS" -eq 1 ]; then
    if [ -z "$PENDING_SIGNAL" ]; then
      PENDING_SIGNAL="$sig"
    fi
    return 0
  fi
  EXIT_SIGNAL="$sig"
  cleanup_on_exit
  if [ "$sig" = "INT" ]; then
    exit 130
  fi
  exit 143
}

flush_pending_signal() {
  DEFER_SIGNALS=0
  if [ -n "$PENDING_SIGNAL" ]; then
    local sig="$PENDING_SIGNAL"
    PENDING_SIGNAL=""
    handle_signal "$sig"
  fi
}

trap 'cleanup_on_exit' EXIT
trap 'handle_signal INT' INT
trap 'handle_signal TERM' TERM

attempt=0
while [ "$attempt" -lt 20 ]; do
  attempt=$((attempt + 1))
  candidate="$TMP_ROOT/ippeveprinter.$$.$RANDOM"
  if [ ! -e "$candidate" ]; then
    SPOOL_DIR="$candidate"
    if mkdir -m 0700 "$SPOOL_DIR" 2>/dev/null; then
      break
    fi
    SPOOL_DIR=""
  fi
done
if [ -z "$SPOOL_DIR" ]; then
  echo "reference-printer.sh: failed to create spool directory under $TMP_ROOT" >&2
  exit 1
fi
LOG_FILE="$SPOOL_DIR/ippeveprinter.log"

# Bind only to loopback via -n localhost (listens on 127.0.0.1 and ::1) and
# disable DNS-SD/Avahi announcements with -r off so headless CI works cleanly.
DEFER_SIGNALS=1
if [ -z "$PENDING_SIGNAL" ]; then
  "$IPPEVEPRINTER" \
    -r off \
    -n localhost \
    -p "$PORT" \
    -d "$SPOOL_DIR" \
    -2 \
    -s 60,60 \
    -f application/pdf,application/octet-stream,image/pwg-raster,image/jpeg \
    "ipp-fetch-reference" \
    >"$LOG_FILE" 2>&1 </dev/null &
  PRINTER_PID=$!
fi
flush_pending_signal

if ! wait_for_printer "$PRINTER_PID" "$HTTP_URL" "$IPP_URL" "$LOG_FILE"; then
  exit 1
fi

if [ "$MODE" = "run" ]; then
  export IPP_REFERENCE_URL="$IPP_URL"
  echo "IPP_REFERENCE_URL=$IPP_URL" >&2
  DEFER_SIGNALS=1
  if [ -z "$PENDING_SIGNAL" ]; then
    set -m
    (
      trap - INT QUIT
      exec "$@"
    ) <&0 &
    CMD_PID=$!
    set +m
    CMD_PGID="$CMD_PID"
  fi
  flush_pending_signal
  run_rc=0
  wait "$CMD_PID" || run_rc=$?
  CMD_PID=""
  CMD_PGID=""
  if [ "$run_rc" -ne 0 ] && [ -f "$LOG_FILE" ] && [ -s "$LOG_FILE" ]; then
    echo "--- ippeveprinter log ---" >&2
    cat "$LOG_FILE" >&2
  fi
  exit "$run_rc"
fi

TMP_STATE="$TMP_ROOT/.reference-printer.state.$$"
{
  printf 'PID=%s\n' "$PRINTER_PID"
  printf 'PORT=%s\n' "$PORT"
  printf 'SPOOL_DIR=%s\n' "$SPOOL_DIR"
  printf 'IPP_REFERENCE_URL=%s\n' "$IPP_URL"
} > "$TMP_STATE"
DEFER_SIGNALS=1
if [ -z "$PENDING_SIGNAL" ]; then
  mv -f "$TMP_STATE" "$STATE_FILE"
  TMP_STATE=""
  CLEANUP_ACTIVE=0
  trap - EXIT INT TERM
fi
if [ "$CLEANUP_ACTIVE" -eq 1 ]; then
  flush_pending_signal
else
  DEFER_SIGNALS=0
  if [ -n "$PENDING_SIGNAL" ]; then
    sig="$PENDING_SIGNAL"
    PENDING_SIGNAL=""
    kill "-$sig" "$$"
  fi
fi

printf '%s\n' "$IPP_URL"

#!/usr/bin/env bash
set -euo pipefail

# Run stock cups-ipp-utils ipptool conformance checks that apply to an IPP/2.0
# client against a reference printer (e.g. started by scripts/reference-printer.sh).
#
# Usage:
#   ./scripts/reference-printer.sh -- ./scripts/ipptool-conformance.sh
#   ./scripts/ipptool-conformance.sh ipp://127.0.0.1:8631/ipp/print
#   ./scripts/ipptool-conformance.sh --with-ipp20 ipp://127.0.0.1:8631/ipp/print

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
TMP_ROOT="$REPO_ROOT/tmp"

WITH_IPP20=0
TARGET_URL=""

for arg in "$@"; do
  case "$arg" in
    --with-ipp20)
      WITH_IPP20=1
      ;;
    --help|-h)
      echo "Usage: $0 [--with-ipp20] [IPP_URL]" >&2
      exit 0
      ;;
    *)
      if [ -z "$TARGET_URL" ]; then
        TARGET_URL="$arg"
      else
        echo "Unexpected argument: $arg" >&2
        exit 2
      fi
      ;;
  esac
done

TARGET_URL="${TARGET_URL:-${IPP_REFERENCE_URL:-}}"
if [ -z "$TARGET_URL" ]; then
  echo "ipptool-conformance.sh: pass an IPP URL or set IPP_REFERENCE_URL" >&2
  exit 2
fi

IPPTOOL="$(command -v ipptool || true)"
if [ -z "$IPPTOOL" ]; then
  for candidate in /usr/bin/ipptool /usr/local/bin/ipptool; do
    if [ -x "$candidate" ]; then
      IPPTOOL="$candidate"
      break
    fi
  done
fi
if [ -z "$IPPTOOL" ]; then
  echo "ipptool-conformance.sh: ipptool not found. Install cups-ipp-utils." >&2
  exit 1
fi

TEST_DIR=""
for dir in /usr/share/cups/ipptool /usr/local/share/cups/ipptool; do
  if [ -f "$dir/get-printer-attributes.test" ]; then
    TEST_DIR="$dir"
    break
  fi
done
if [ -z "$TEST_DIR" ]; then
  echo "ipptool-conformance.sh: stock ipptool .test files not found under /usr/share/cups/ipptool" >&2
  exit 1
fi

mkdir -p "$TMP_ROOT"
SAMPLE_DIR="$(mktemp -d "$TMP_ROOT/ipptool-sample.XXXXXX")"
SAMPLE_PDF="$SAMPLE_DIR/sample.pdf"
trap 'rm -rf "$SAMPLE_DIR"' EXIT

cat > "$SAMPLE_PDF" <<'EOF'
%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj
xref
0 4
0000000000 65535 f 
0000000009 00000 n 
0000000054 00000 n 
0000000105 00000 n 
trailer<</Size 4/Root 1 0 R>>
startxref
168
%%EOF
EOF

STOCK_TESTS=(
  get-printer-attributes.test
  get-printer-description-attributes.test
  get-job-template-attributes.test
  validate-job.test
  print-job.test
  print-job-and-wait.test
  print-job-letter.test
  print-job-media-col.test
  get-jobs.test
  get-completed-jobs.test
  create-job.test
  identify-printer.test
)

for test_file in "${STOCK_TESTS[@]}"; do
  echo "=== ipptool: $test_file ==="
  "$IPPTOOL" -R -t -f "$SAMPLE_PDF" -d filetype=application/pdf "$TARGET_URL" "$TEST_DIR/$test_file"
done

if [ "$WITH_IPP20" -eq 1 ]; then
  echo "=== ipptool: ipp-2.0.test (RFC 8011 + PWG 5100.12) ==="
  "$IPPTOOL" -V 2.0 -R -t -f "$SAMPLE_PDF" -d filetype=application/pdf -d NOPRINT=1 "$TARGET_URL" "$TEST_DIR/ipp-2.0.test"
fi

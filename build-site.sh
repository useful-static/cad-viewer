#!/bin/bash
# build-site.sh -- the site's build step: stage the converter, then convert the sample.
#
# Run by the deploy in a clean export of the public repo (wrangler.jsonc build.command),
# and by tests/ui-checks.py here. ./fetch-deps.sh stages OpenCascade into vendor/; then
# stp2mesh.mjs converts samples/sample-case.stp to samples/sample-case.cadmesh, the file the
# sample's tour opens, so a visitor's first model opens without the converter (about 1.4 s
# of a 2.5 s first load). The .cadmesh is a binary, so it is built here and never committed.
# Needs node and the network (fetch-deps.sh's first run).

set -euo pipefail
IFS=$'\n\t'

# --- Constants -------------------------------------------------------------
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly HERE
readonly SAMPLE_STEP="${HERE}/samples/sample-case.stp"
readonly SAMPLE_MESH="${HERE}/samples/sample-case.cadmesh"

# --- Helpers ---------------------------------------------------------------
log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

usage() {
	cat <<USAGE
usage: $(basename "$0") [--help]

  ./fetch-deps.sh, then samples/sample-case.stp -> samples/sample-case.cadmesh
  (converted again only when the STEP file is newer than the mesh)
USAGE
	exit 2
}

# --- Sample ----------------------------------------------------------------
sample::convert() {
	[ -f "${SAMPLE_STEP}" ] || die "${SAMPLE_STEP} is missing (samples/gen-sample.py writes it)"
	if [ -f "${SAMPLE_MESH}" ] && [ "${SAMPLE_MESH}" -nt "${SAMPLE_STEP}" ]; then
		log "sample: ${SAMPLE_MESH} is current"
		return
	fi
	log "sample: converting ${SAMPLE_STEP}"
	node "${HERE}/stp2mesh.mjs" "${SAMPLE_STEP}" -o "${SAMPLE_MESH}"
}

main() {
	case "${1:-}" in
		'') ;;
		*) usage ;;
	esac
	"${HERE}/fetch-deps.sh"
	sample::convert
}

main "$@"

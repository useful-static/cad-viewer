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
usage: $(basename "$0") [--serve] [--help]

  ./fetch-deps.sh, then samples/sample-case.stp -> samples/sample-case.cadmesh
  (converted again only when the STEP file is newer than the mesh)

  --serve  also strip the comments from js/*.js (strip-comments.mjs): the deploy's
           build, in its clean export only -- refused in a git checkout, whose
           sources would lose their comments
USAGE
	exit 2
}

# --- Served copy -----------------------------------------------------------
# A first visit downloads every first-phase module before the page starts; their comments are
# 43% of them compressed (376 KB -> 214 KB without). The repo keeps them: only the export the
# deploy builds is stripped, and strip-comments.mjs checks each file's tokens are unchanged.
serve::strip() {
	if [ -e "${HERE}/.git" ] || [ -e "${HERE}/export-public.py" ]; then
		die "--serve strips js/ in place: run it in a deploy's clean export, not in a checkout (${HERE})"
	fi
	node "${HERE}/strip-comments.mjs" "${HERE}"/js/*.js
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
	local serve=0
	case "${1:-}" in
		'') ;;
		--serve) serve=1 ;;
		*) usage ;;
	esac
	# (refused before any download: a checkout is never half-built)
	if [ "${serve}" = 1 ] && { [ -e "${HERE}/.git" ] || [ -e "${HERE}/export-public.py" ]; }; then
		serve::strip
	fi
	"${HERE}/fetch-deps.sh"
	sample::convert
	if [ "${serve}" = 1 ]; then serve::strip; fi
}

main "$@"

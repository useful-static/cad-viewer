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
           sources would lose their comments -- write the converter's WASM
           brotli 11 compressed beside it (brotli-wasm.mjs, served by worker.js),
           and stamp sw.js with a hash of the served files (its BUILD: cache first
           for that build)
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
	node "${HERE}/strip-comments.mjs" "${HERE}/index.html" "${HERE}/check.html" "${HERE}/list.html" "${HERE}"/js/*.js
	if command -v terser >/dev/null 2>&1; then
		local f base
		for f in "${HERE}"/js/*.js; do
			base="$(basename "${f}")"
			# Classic scripts (no top-level import/export) stay comment-stripped only.
			case "${base}" in boot-check.js|step-worker.js) continue ;; esac
			terser "${f}" --module --compress --mangle --comments '/^!|@license/' -o "${f}.min"
			mv "${f}.min" "${f}"
		done
		log "terser: minified ES modules in js/"
	fi
}

# The build's name in sw.js: a hash of every file the site serves (after the strip, so it is the
# served bytes'), sw.js too as it is before the stamp. sw.js's BUILD 'dev' is network first; a
# build's is cache first, and a new hash is a new sw.js, which the browser installs whole on its
# next visit.
serve::stamp() {
	local sw="${HERE}/sw.js" hash
	grep -qx "const BUILD = 'dev';" "${sw}" || die "sw.js has no \"const BUILD = 'dev';\" line to stamp"
	hash="$(cd "${HERE}" && find . -type f ! -path './.git/*' ! -path './node_modules/*' -print0 \
		| LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16)"
	sed -i "s/^const BUILD = 'dev';\$/const BUILD = '${hash}';/" "${sw}"
	grep -qx "const BUILD = '${hash}';" "${sw}" || die "sw.js was not stamped"
	log "sw.js: build ${hash}"
}

# The converter's WASM sent brotli 11 compressed: X.wasm.br beside each X.wasm, which worker.js
# serves to a browser that accepts br (2,800,863 bytes where Cloudflare's own compression sends
# 3,925,269), and the side tables the converter reads on first use (occt-tables.bin, which
# Cloudflare sends uncompressed) the same way. Before the stamp, so the build's name covers them.
serve::brotli() {
	local w files=()
	# (the full converters, and the STEP + BREP ones in lite/ the page runs for every other format)
	local v="${HERE}/vendor/occt-import-js"
	for w in "${v}/occt-import-js.wasm" "${v}/mt/occt-import-js.wasm" "${v}/lite/occt-import-js.wasm" "${v}/lite/mt/occt-import-js.wasm"; do
		[ -f "${w}" ] || die "${w} is missing (fetch-deps.sh stages it)"
		files+=("${w}")
		# a converter built with side tables has them beside it (the stock one has none)
		[ -f "${w%/*}/occt-tables.bin" ] && files+=("${w%/*}/occt-tables.bin")
		# (and a STEP + BREP one split in two, its second part: occt-progress/split-cold.py)
		[ -f "${w%/*}/occt-cold.wasm" ] && files+=("${w%/*}/occt-cold.wasm")
	done
	node "${HERE}/brotli-wasm.mjs" "${files[@]}"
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
	node "${HERE}/make-og-image.mjs" "${HERE}/og-image.png"
	if [ "${serve}" = 1 ]; then serve::strip; serve::brotli; serve::stamp; fi
}

main "$@"

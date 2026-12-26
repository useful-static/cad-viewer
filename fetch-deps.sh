#!/usr/bin/env bash
# Stage the one third-party runtime the viewer needs -- occt-import-js
# (OpenCascade compiled to WASM, LGPL-2.1) -- into vendor/occt-import-js/.
# The .wasm is a binary, so it is gitignored and fetched here instead, pinned
# by sha256; a mismatch stages nothing.
#
# Default: OUR build, 0.0.23-progress45 -- occt-import-js 0.0.23 plus
# occt-progress/progress.patch, which reports the import's progress to the page
# (Module.onProgress), compiles with -O3, returns the file's colours as sRGB,
# closes open solids whose missing faces are planar and reports each body's
# b-rep status (brep_kind) and finds face colours through a component index
# (progress10) and returns each mesh's arrays as typed arrays, the same values
# (progress11), and occt-progress/occt.patch, which removes wasted work in
# quadratic loops in OpenCascade, caches BRep_Tool::CurveOnPlane's projection
# (progress8: 14-16 % off a conversion; progress10 a further 11-16 %), builds
# the STEP scanner as flex's batch scanner, reading blocks, not one character
# per call (progress12), finds the pairs of a face's wires that can intersect
# through a grid over their boxes instead of testing every pair (progress13),
# repairs a large shell's faces on the threads of the multi-core build, in an
# order that keeps the result (progress14), orients a many-wire face's wires
# on those threads too (progress15), keeps OpenCascade's rarely read tables in
# occt-tables.bin beside the .wasm and links no STEP / IGES writer
# (progress16), and fixes the mesher's time and memory on
# faces with many holes (the stock build leaves such faces unmeshed once
# WASM runs out of memory). progress19 copies a shape in healing only when a part
# of it changed, scans STEP without flex's backtracking, takes each normal from
# the face's surface, not the triangles around the point, and inserts a face's
# points along a Hilbert curve. progress20 heals a STEP file's solids on several
# threads (multi-core build), leaves out work the import never reads, searches
# the mesher's large circles faster, and opens a STEP file with a damaged or
# missing record instead of failing it whole; undamaged files mesh as in
# progress19. progress21 fills a STEP file's entities from their records on
# several threads (multi-core build) and stores a number that fails to read
# as 0, not as memory had it; undamaged files mesh as in progress20.
# progress22 parses a large STEP file in stretches on several threads
# (multi-core build); undamaged files mesh as in progress21. progress23 checks
# a many-hole face's wires and keeps the mesher's circles through grids, the
# same tests in the same order; undamaged files mesh as in progress22.
# progress24 fixes a large solid's edges against their faces on several
# threads (multi-core build); undamaged files mesh as in progress23.
# progress25 samples a many-hole face's wires for its 2D classifier on
# several threads (multi-core build); undamaged files mesh as in progress24.
# progress26 meshes the faces with the most edges first (multi-core build), so
# the longest are not left to the end; undamaged files mesh as in progress25.
# progress27 finds what each entity of a large file refers to on several threads
# (multi-core build); undamaged files mesh as in progress26.
# progress28 checks the faces with many holes first when meshing, each with all
# the threads (multi-core build); undamaged files mesh as in progress27.
# progress29 remembers each kind of object's type checks (handle down-casts),
# the same answers; undamaged files mesh as in progress28.
# progress30 reads a STEP file's record types through one table lookup and
# finds where to split a large file faster; undamaged files mesh as in
# progress29. progress31 finds each face's colour over a list of the
# document's simple shapes made once per body; undamaged files mesh as in
# progress30. progress32 sorts a face's points for the mesher on a plain list
# of their sort keys; undamaged files mesh as in progress31. progress33
# samples a many-hole face's wires once per solid orientation check, not once
# per classifier; undamaged files mesh as in progress32. progress34 measures
# the edge tolerances of planar faces on the threads before raising them in
# order; undamaged files mesh as in progress33. progress35's mesher reads
# each circle of its point-in-circle test from a flat array; undamaged files
# mesh as in progress34. progress36's mesher takes the importer's bounding
# box of the same shape, and analyses a many-wire face's wire orders on the
# threads; undamaged files mesh as in progress35. progress37 builds a mesh's
# brep_faces in one JavaScript call; undamaged files mesh as in progress36.
# progress38's solid classifier computes its box only when read, and its
# STEP reader resolves #n references through a table indexed by the number;
# undamaged files mesh as in progress37. progress39's shape healing answers
# a repeated walk of its replacement records from the last ones that recorded
# nothing; undamaged files mesh as in progress38. progress40's shape healing
# answers a walk of replacement records that recorded nothing with the shape
# itself; undamaged files mesh as in progress39. progress42 converts a damaged
# file the same whatever was converted before it and on however many threads
# (a number that cannot be read is 0, no table is read before it is filled, no
# shape is chosen by its address, a reference to a missing record is to none, a
# shared curve is not reversed for one edge), and refuses a damaged BREP that
# stopped the converter; undamaged files mesh as in progress40 (progress41: not released).
# progress43 bounds, by counts of steps, the loops a damaged number made endless,
# and catches what a damaged file threw; undamaged files mesh as in progress42,
# but for two parts in different units on one curve, which now each keep their size.
# progress44's mesher calculates a B-spline surface's spans, a mesh node's normal and
# a triangle that fits once each while it refines a face, and opens or refuses the
# damaged BREP files that stopped the converter; undamaged files mesh as in progress43.
# progress45's lite/ converters come in two parts: occt-import-js.wasm, the functions
# conversions run, and occt-cold.wasm, the rest, read when one of them is called
# (occt-progress/split-cold.py); the same code, and the full converters are progress44's.
# Two builds of it:
# single-threaded, and in mt/ the
# multi-core one (faces meshed on up to 4 threads, for cross-origin isolated
# pages on devices with the memory: js/converter-choice.js); and in lite/ both
# again for STEP and BREP alone (no IGES reader, a smaller download).
# Built by occt-progress/build.sh, hosted under
# https://assets.known.name/occt-import-js/. Up to progress16 its meshes were
# byte-identical to the stock build's wherever that meshed every face
# (occt-progress/compare.sh); progress19's differ in the normals and in some
# faces' triangles (tests/cadmesh-geom-equiv.mjs).
# --stock: the unmodified 0.0.23 from the npm registry (no progress; the page
# then shows an estimate).
#
# The viewer itself runs without either: .cadmesh files load directly. Only
# STEP / IGES / BREP import (browser worker and stp2mesh.mjs) needs these files.

set -euo pipefail

readonly HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly DEST="${HERE}/vendor/occt-import-js"
readonly CACHE="${XDG_CACHE_HOME:-${HOME}/.cache}/cad-viewer"

readonly PROGRESS_VERSION="0.0.23-progress45"
readonly PROGRESS_BASE="https://assets.known.name/occt-import-js/${PROGRESS_VERSION}"
# file -> sha256 (occt-progress/build.sh prints these); mt/ is the multi-core
# build (build.sh --threads 4), which the page uses where js/converter-choice.js
# allows; lite/ and lite/mt/ are the same two without IGES (--no-iges);
# occt-tables.bin is the side tables each build reads on first use, and
# occt-cold.wasm a lite one's second part
readonly -A PROGRESS_SHA=(
	[occt-import-js.js]="d3be34f95d10ff7f47115afab781cabcfd65bd3e650bbc623f0ab107f210366f"
	[occt-import-js.wasm]="61497292a73d94a0f9af3d584af1ab3ea1b90194169cd8725049efd9dcef58ed"
	[occt-tables.bin]="aa914d96591a2e0ce2c4d35dcb3fce13fcc727a2bc86e51cbb9a5a9e505c4445"
	[mt/occt-import-js.js]="111b248337bdb78736723b556c6b275fbb2cbbf203b1f48d5379521abe1960a0"
	[mt/occt-import-js.wasm]="ee0307fa674b01f2291d0fad4d69df50995bc414612ea5533f51d0775d5fb8f1"
	[mt/occt-tables.bin]="aa914d96591a2e0ce2c4d35dcb3fce13fcc727a2bc86e51cbb9a5a9e505c4445"
	[lite/occt-import-js.js]="0cc6108ebb3d82da4ec874f79f17e1df162f6954a1f084c7b19e19c890207100"
	[lite/occt-import-js.wasm]="7b0b0bce1a907cc4935b3d36ec8d787e561676f2ff385eee88e0d93e820a5f96"
	[lite/occt-cold.wasm]="4962fe98ed5c3a34734a13f495b6f3fca6b060c9af08e75cf1b412c06d80978f"
	[lite/occt-tables.bin]="aa914d96591a2e0ce2c4d35dcb3fce13fcc727a2bc86e51cbb9a5a9e505c4445"
	[lite/mt/occt-import-js.js]="023de00436c062380009a18c77d03b09d518c707bdabb75aa054e4873451ddee"
	[lite/mt/occt-import-js.wasm]="74a80e335bba169f8544d5ccfbd96a8706b986da1602d55cc0535d1c523c3536"
	[lite/mt/occt-cold.wasm]="b51303ac1096be7f91cf33bf4113411412f8c206ad22fddabedc25a56aabf960"
	[lite/mt/occt-tables.bin]="aa914d96591a2e0ce2c4d35dcb3fce13fcc727a2bc86e51cbb9a5a9e505c4445"
	[license.occt-import-js.txt]="7ffe1954587c77dfba1cf8eb9b2ea743671fa6e63f9e7a2f258119d42e14eefe"
	[license.occt.txt]="090f8eb6ba63e72887c1f89b009fb1656cfda02d83b6e9805b20468520a5d77f"
	[NOTICE.txt]="66b0ce958eb690d43013c74c402e5a2482048092ce9c749bf61db9b7b51e73bf"
)

readonly STOCK_VERSION="0.0.23"
readonly STOCK_SHA256="eaab9ca7bf02799360d8fc70468dc8bf78eb2073c3fafb1ff982006e558fc1f3"

usage() {
	cat <<USAGE
usage: $(basename "$0") [--stock] [--check]

  Stage occt-import-js into ${DEST}:
    default   ${PROGRESS_VERSION} (with progress reporting) from ${PROGRESS_BASE}/
    --stock   ${STOCK_VERSION} from the npm registry (tarball sha256-pinned)
  --check     only report whether the staged copy is present and current
USAGE
}

staged_ok() {
	[[ -f "${DEST}/occt-import-js.wasm" && -f "${DEST}/occt-import-js.js" && -f "${DEST}/package.json" ]] \
		&& [[ -f "${DEST}/lite/occt-import-js.wasm" && -f "${DEST}/lite/package.json" ]] \
		&& [[ "$(cat "${DEST}/VERSION" 2>/dev/null)" == "$1" ]] \
		&& { [[ "$1" == "${STOCK_VERSION}" ]] || [[ -f "${DEST}/mt/occt-import-js.wasm" && -f "${DEST}/lite/mt/occt-import-js.wasm" ]]; }
}

finish() { # version
	# occt-import-js.js is CommonJS (stp2mesh.mjs require()s it); the viewer's
	# own package.json says "type": "module", so mark this directory back.
	echo '{ "type": "commonjs" }' > "${DEST}/package.json"
	echo '{ "type": "commonjs" }' > "${DEST}/lite/package.json"
	echo "$1" > "${DEST}/VERSION"
	echo "OK staged occt-import-js $1 in ${DEST}"
}

fetch_progress() {
	local dir="${CACHE}/${PROGRESS_VERSION}" f got want
	mkdir -p "${dir}/mt" "${dir}/lite/mt"
	for f in "${!PROGRESS_SHA[@]}"; do
		want="${PROGRESS_SHA[${f}]}"
		got=""
		[[ -f "${dir}/${f}" ]] && got="$(sha256sum "${dir}/${f}" | cut -d' ' -f1)"
		if [[ "${got}" != "${want}" ]]; then
			curl -fsSL --retry 3 -o "${dir}/${f}.part" "${PROGRESS_BASE}/${f}"
			mv "${dir}/${f}.part" "${dir}/${f}"
			got="$(sha256sum "${dir}/${f}" | cut -d' ' -f1)"
		fi
		if [[ "${got}" != "${want}" ]]; then
			echo "FAIL: sha256 mismatch for ${f}: got ${got}, want ${want}" >&2
			mv -f "${dir}/${f}" "${dir}/${f}.bad"
			return 1
		fi
	done
	mkdir -p "${DEST}/mt" "${DEST}/lite/mt"
	for f in "${!PROGRESS_SHA[@]}"; do cp "${dir}/${f}" "${DEST}/${f}"; done
	# a release without the STEP + BREP builds (before progress17): lite/ gets the full ones,
	# which read those formats too, so the page's lite/ address works either way
	if [[ ! -v 'PROGRESS_SHA[lite/occt-import-js.wasm]' ]]; then
		for f in occt-import-js.js occt-import-js.wasm occt-tables.bin; do
			[[ -f "${DEST}/${f}" ]] && cp "${DEST}/${f}" "${DEST}/lite/${f}"
			[[ -f "${DEST}/mt/${f}" ]] && cp "${DEST}/mt/${f}" "${DEST}/lite/mt/${f}"
		done
	fi
	finish "${PROGRESS_VERSION}"
}

fetch_stock() {
	mkdir -p "${CACHE}"
	local tgz="${CACHE}/occt-import-js-${STOCK_VERSION}.tgz"
	local got=""
	[[ -f "${tgz}" ]] && got="$(sha256sum "${tgz}" | cut -d' ' -f1)"
	if [[ "${got}" != "${STOCK_SHA256}" ]]; then
		# Missing, or a cached copy that does not verify (truncated, tampered):
		# set it aside and fetch fresh, so one bad download is not permanent.
		[[ -f "${tgz}" ]] && mv -f "${tgz}" "${tgz}.bad"
		curl -fsSL --retry 3 -o "${tgz}.part" \
			"https://registry.npmjs.org/occt-import-js/-/occt-import-js-${STOCK_VERSION}.tgz"
		mv "${tgz}.part" "${tgz}"
		got="$(sha256sum "${tgz}" | cut -d' ' -f1)"
	fi
	if [[ "${got}" != "${STOCK_SHA256}" ]]; then
		echo "FAIL: sha256 mismatch for ${tgz}: got ${got}, want ${STOCK_SHA256}" >&2
		mv -f "${tgz}" "${tgz}.bad"
		return 1
	fi
	# Extract into a fresh empty dir; copy out only the runtime files. The EXIT
	# trap (set at the top level) removes it on every path, including a set -e
	# abort in tar or cp, which a RETURN trap does not see.
	EXTRACT_DIR="$(mktemp -d "${CACHE}/extract.XXXXXX")"
	local tmp="${EXTRACT_DIR}"
	tar -xzf "${tgz}" -C "${tmp}" package/dist
	mkdir -p "${DEST}"
	# the stock release has no multi-core build: the page must not find ours. Nor a STEP + BREP
	# one: lite/ gets the same full converter, which reads those too
	rm -rf "${DEST}/NOTICE.txt" "${DEST}/mt" "${DEST}/lite" "${DEST}/occt-tables.bin"
	mkdir -p "${DEST}/lite"
	cp "${tmp}/package/dist/occt-import-js.js" "${tmp}/package/dist/occt-import-js.wasm" \
		"${tmp}/package/dist/license.occt-import-js.txt" "${tmp}/package/dist/license.occt.txt" "${DEST}/"
	cp "${tmp}/package/dist/occt-import-js.js" "${tmp}/package/dist/occt-import-js.wasm" "${DEST}/lite/"
	finish "${STOCK_VERSION}"
}

main() {
	local want="${PROGRESS_VERSION}" check=0
	while (($#)); do
		case "$1" in
			-h | --help) usage; return 0 ;;
			--stock) want="${STOCK_VERSION}"; shift ;;
			--check) check=1; shift ;;
			*) usage >&2; return 2 ;;
		esac
	done
	if ((check)); then
		if staged_ok "${want}"; then echo "OK occt-import-js ${want} staged in ${DEST}"; return 0; fi
		echo "MISSING occt-import-js ${want} in ${DEST}"
		return 1
	fi
	if staged_ok "${want}"; then
		echo "OK occt-import-js ${want} already staged"
		return 0
	fi
	if [[ "${want}" == "${STOCK_VERSION}" ]]; then fetch_stock; else fetch_progress; fi
}

EXTRACT_DIR=""
trap '[[ -n "${EXTRACT_DIR}" ]] && rm -rf "${EXTRACT_DIR}"' EXIT
main "$@"

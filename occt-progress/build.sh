#!/usr/bin/env bash
# Build occt-import-js 0.0.23 (OpenCascade -> WebAssembly) WITH progress
# reporting: progress.patch passes an OpenCascade Message_ProgressRange through
# the STEP/IGES transfer and the meshing, and calls Module.onProgress(phase,
# fraction) from the WASM, so the viewer can show real progress instead of a
# guess. It also compiles with -O3 instead of upstream's -Oz, and copies the
# file into the WASM in one typed-array copy instead of element by element.
# Before meshing it closes each open SOLID whose missing faces are planar
# (CapPlanarHoles: a planar closed loop of the body's own free edges, not a
# hole in a face that is still there, gets a face on those edges; coplanar
# loops nest into one face with holes; all of a body's loops or none; no face
# is rebuilt, so colours stay; a shell outside any solid is a surface model
# and is never capped),
# and it reports each body's b-rep status (brep_kind: closed, capped, sheet,
# open) and the distinct cap faces it added (brep_caps). A flat sheet or a
# non-planar hole is left as is. Gate: tests/heal-probe.sh --fixtures.
# occt.patch removes wasted work in OpenCascade, output-neutral (gate:
# compare.sh, every converted mesh byte-identical), each piece done only when
# the test it used to precede does not skip it:
# - ShapeFix_IntersectionTool::FixSelfIntersectWire computed, for every wire it
#   checked, a tolerance over the WHOLE face (context apply + vertex walk);
# - ShapeFix_IntersectionTool::FixIntersectingWires built two wire objects for
#   every pair of a face's wires before the box test that skips most pairs;
# - ShapeFix_Face::FixOrientation copied a shape for every pair of wires;
# - BRepMesh_FaceChecker::perform queried every segment of a wire against every
#   later wire's box tree, even when the two wires' boxes are apart;
# - BRepMesh_CircleTool added each of the large circumcircles at the edge of
#   the growing triangulation to every grid cell it covers (they now go in a
#   separate list, merged back in the same order);
# and the mesher kept each edge's points in std::deques, 4 KB apiece and never
# freed, about 32 KB an edge (now std::vectors). The first four were quadratic
# in a face's wires; the last two together ran a 25.7 MB assembly into WASM's
# 2 GB ceiling, so a face with thousands of holes was silently left unmeshed.
# Two changes since progress19 do alter the mesh (gate: tests/cadmesh-geom-equiv.mjs):
# progress.patch takes each normal from the face's surface instead of averaging
# the triangles around the point, and occt.patch inserts a face's points in
# BRepMesh_Delaun along a Hilbert curve instead of sorted along one direction,
# which may turn the triangles of points that allow more than one triangulation.
# --threads N builds the multi-core variant: emscripten pthreads, faces meshed
# in parallel on at most N threads (progress.patch caps OCCT's pool at 4, the
# measured best), and mimalloc, without which the threads queue on the default
# allocator's lock and the build is slower than one thread. It meshes the same
# triangles; a page can run it only when cross-origin isolated (COOP/COEP).
# It also heals a STEP file's solids beside each other (occt.patch,
# STEPControl_ActorRead::healAhead), those that share geometry on one thread.
# save-occt-patch.py writes the work tree's changes back to the two patches.
# The sources are reset to the pinned commits before patching on every run.
# Everything else is the upstream build (emscripten 3.1.69, the same OCCT
# commit as the published 0.0.23).
#
# Output: <out>/occt-import-js.js, <out>/occt-import-js.wasm, and (patched builds)
# <out>/occt-tables.bin, OpenCascade's large tables the module reads on first use
# (side-tables.py); and their sha256. With --no-iges also <out>/occt-cold.wasm: that
# converter comes in two parts, the functions conversions run (hot-functions.txt,
# recorded by record-functions.py) and the rest, read when one is called (split-cold.py).
# The work tree (sources, emsdk, objects) lives under the cache directory:
# it is large and machine-local, never in git. Re-running reuses what is there.
#
# Licences: occt-import-js and OpenCascade are LGPL-2.1 (OCCT with its
# exception); progress.patch is the modification, published with the viewer.

set -euo pipefail

readonly HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly OIJ_TAG="0.0.23"
readonly OIJ_URL="https://github.com/kovacsv/occt-import-js.git"
readonly OCCT_COMMIT="d2abb6d844231cb8f29be6894440874a4700e4a5" # the submodule commit at 0.0.23
readonly OCCT_URL="https://github.com/Open-Cascade-SAS/OCCT.git"
readonly EMSDK_URL="https://github.com/emscripten-core/emsdk.git"
readonly EMSDK_VER="3.1.69" # tools/setup_emscripten_win.bat at 0.0.23

usage() {
	cat <<EOF
usage: $(basename "$0") [--work DIR] [--out DIR] [--jobs N] [--threads N] [--no-iges] [--fetch-only] [--no-patch] [--profiling] [--malloc A] [--cflags F]
  --work DIR    work tree (default ~/.cache/occt-wasm)
  --out DIR     where the built .js/.wasm go (default <work>/out, <work>/out-mt with --threads,
                -lite after either with --no-iges)
  --no-iges     the STEP + BREP converter: no IGES reader linked (OCCT_IMPORT_NO_IGES); the page
                runs it for every file but an IGES one (needs the patch)
  --jobs N      parallel compile jobs (default nproc)
  --threads N   the multi-core variant, meshing on up to N threads (4 = what the patch caps OCCT at)
  --fetch-only  only fetch the sources and the toolchain
  --no-patch    build the unmodified upstream (a control for the patch)
  --profiling   keep the function names (--profiling-funcs) for node --cpu-prof, and the converter
                whole with --no-iges; not for publishing
  --malloc A    link allocator A (dlmalloc, emmalloc, mimalloc); default: emscripten's
  --cflags F    extra compile flags (an experiment, e.g. -msimd128; gate it with compare.sh)
EOF
}

log() { echo "[$(date +%H:%M:%S)] $*"; }

main() {
	local work="${XDG_CACHE_HOME:-${HOME}/.cache}/occt-wasm" out="" jobs fetch_only=0 patch=1 threads=0 profiling=0 malloc="" extra_cflags="" lite=0
	jobs="$(nproc)"
	while (($#)); do
		case "$1" in
			--work) work="$2"; shift 2 ;;
			--out) out="$2"; shift 2 ;;
			--jobs) jobs="$2"; shift 2 ;;
			--threads)
				[[ "${2:-}" =~ ^[1-9][0-9]*$ ]] || { echo "--threads needs a positive number" >&2; return 2; }
				threads="$2"; shift 2 ;;
			--no-iges) lite=1; shift ;;
			--fetch-only) fetch_only=1; shift ;;
			--no-patch) patch=0; shift ;;
			--profiling) profiling=1; shift ;;
			--malloc)
				[[ "${2:-}" =~ ^(dlmalloc|emmalloc|mimalloc)$ ]] || { echo "--malloc takes dlmalloc, emmalloc or mimalloc" >&2; return 2; }
				malloc="$2"; shift 2 ;;
			--cflags) extra_cflags="$2"; shift 2 ;;
			-h | --help) usage; return 0 ;;
			*) usage >&2; return 2 ;;
		esac
	done
	((lite && !patch)) && { echo "--no-iges needs the patch (progress.patch defines the switch)" >&2; return 2; }
	out="${out:-${work}/out$( ((threads)) && echo -mt)$( ((lite)) && echo -lite)}"
	mkdir -p "${work}"
	local src="${work}/occt-import-js"

	if [[ ! -d "${src}/.git" ]]; then
		log "cloning occt-import-js ${OIJ_TAG}"
		git clone -q --depth 1 --branch "${OIJ_TAG}" "${OIJ_URL}" "${src}"
	fi
	if [[ ! -f "${src}/occt/src/Standard/Standard.hxx" ]]; then
		log "fetching OpenCascade ${OCCT_COMMIT}"
		rm -rf "${src}/occt"
		git init -q "${src}/occt"
		git -C "${src}/occt" fetch -q --depth 1 "${OCCT_URL}" "${OCCT_COMMIT}"
		git -C "${src}/occt" -c advice.detachedHead=false checkout -q FETCH_HEAD
	fi
	if [[ ! -x "${work}/emsdk/emsdk" ]]; then
		log "cloning emsdk"
		git clone -q "${EMSDK_URL}" "${work}/emsdk"
	fi
	if [[ ! -f "${work}/emsdk/.emsdk-${EMSDK_VER}-ok" ]]; then
		log "installing emscripten ${EMSDK_VER}"
		(cd "${work}/emsdk" && ./emsdk install "${EMSDK_VER}" && ./emsdk activate "${EMSDK_VER}") > "${work}/emsdk-install.log" 2>&1
		touch "${work}/emsdk/.emsdk-${EMSDK_VER}-ok"
	fi
	((fetch_only)) && { log "fetched"; return 0; }

	# patch (idempotent: start from the pristine sources each time; a file the
	# checkout does not change keeps its timestamp, so a rebuild recompiles
	# only what the patches touch)
	git -C "${src}" checkout -q -- occt-import-js CMakeLists.txt
	rm -f "${src}/occt-import-js/src/progress.hpp"
	git -C "${src}/occt" checkout -q -- .
	# the files occt.patch adds (save-occt-patch.py OCCT_NEW_FILES)
	rm -f "${src}/occt/src/Resource/Resource_SideTables.hxx" "${src}/occt/src/Resource/Resource_SideTables.cxx"
	if ((patch)); then
		log "applying progress.patch and occt.patch"
		git -C "${src}" apply "${HERE}/progress.patch"
		git -C "${src}/occt" apply "${HERE}/occt.patch"
	fi

	# shellcheck disable=SC1091
	source "${work}/emsdk/emsdk_env.sh" > /dev/null 2>&1
	# (the STEP + BREP build in a directory of its own: its define would otherwise recompile the
	# whole of OpenCascade at each switch between the two)
	local bdir="${src}/build/wasm-$( ((patch)) && echo progress || echo upstream)$( ((threads)) && echo -mt)$( ((lite)) && echo -lite)"
	log "configuring in ${bdir}"
	# OpenCascade's assert messages embed __FILE__: map the work tree to "."
	# so the published WASM names no build machine's paths
	local cflags="-ffile-prefix-map=${src}=.${extra_cflags:+ ${extra_cflags}}" ldflags=""
	((lite)) && cflags="${cflags} -DOCCT_IMPORT_NO_IGES"
	if ((threads)); then
		cflags="-pthread ${cflags}"
		# the workers are started with the module (never mid-import, which
		# would need the thread to yield), no more than the machine has cores
		ldflags="-pthread -sPTHREAD_POOL_SIZE=Math.min(${threads},navigator.hardwareConcurrency) -sMAXIMUM_MEMORY=4GB -sMALLOC=mimalloc"
	fi
	# a profiling build: the function names kept in the WASM (a link flag:
	# the same code, for `node --cpu-prof`), never one to publish
	# (the STEP + BREP converter is linked so too: split-cold.py below knows its functions by name,
	# and leaves none of the names)
	((profiling || lite)) && ldflags="${ldflags} --profiling-funcs"
	# an allocator other than the default (the multi-core build sets mimalloc)
	[[ -n "${malloc}" ]] && ldflags="${ldflags} -sMALLOC=${malloc}"
	(cd "${src}" && emcmake cmake -B "${bdir}" -G "Unix Makefiles" -DEMSCRIPTEN=1 -DCMAKE_BUILD_TYPE=Release \
		"-DCMAKE_C_FLAGS=${cflags}" "-DCMAKE_CXX_FLAGS=${cflags}" "-DCMAKE_EXE_LINKER_FLAGS=${ldflags}" .) > "${work}/cmake.log" 2>&1
	log "building with ${jobs} jobs (log: ${work}/make.log)"
	emmake make -C "${bdir}" -j "${jobs}" > "${work}/make.log" 2>&1
	mkdir -p "${out}"
	cp "${bdir}/Release/occt-import-js.js" "${bdir}/Release/occt-import-js.wasm" "${out}/"
	local files=(occt-import-js.js occt-import-js.wasm)
	if ((patch)); then
		# the tables the patched module reads on first use (Resource_SideTables.cxx), from the same
		# sources, with the hash that file was made for
		local fnv want
		fnv="$(python3 "${HERE}/side-tables.py" "${src}/occt" "${out}/occt-tables.bin")"
		want="$(sed -n 's/^#define RESOURCE_SIDE_TABLES_FNV \(0x[0-9a-f]*\)ULL$/\1/p' "${src}/occt/src/Resource/Resource_SideTables.cxx")"
		if [[ "${fnv}" != "${want}" ]]; then
			log "FAIL: occt-tables.bin hashes to ${fnv}, Resource_SideTables.cxx expects ${want:-nothing}"
			return 1
		fi
		files+=(occt-tables.bin)
	fi
	# the STEP + BREP converter in two: what conversions run, and the rest, read when first called
	if ((lite && !profiling)); then
		python3 "${HERE}/split-cold.py" "${out}" --bin "${work}/emsdk/upstream/bin"
		files+=(occt-cold.wasm)
	fi
	(cd "${out}" && sha256sum "${files[@]}" | tee SHA256SUMS)
	log "built into ${out}"
}

main "$@"

#!/usr/bin/env python3
"""Record which of the converter's functions conversions run: hot-functions.txt, which split-cold.py keeps in
the first part.

    record-functions.py --dir MT --dir ONE --bin EMSDK/upstream/bin FILE... [--node node] [--jobs 4]
    record-functions.py --dir MT --dir ONE --bin ... --list files.txt [--unseen]

MT, ONE: the multi-core and the one-thread STEP + BREP converters with their names (build.sh --no-iges
--profiling --out DIR, with and without --threads 4). Both, as the linker makes one of functions with the same
code, under the name of any of them: 789 names of one build's list were not in the other.
Each file is converted twice in a module of its own, and all of them one after another, in a few orders, in
modules that go on (what a conversion leaves is freed by the next, in the order it comes to). They are called as
the page calls them: with settings and a progress callback. A list recorded without them lacked the functions
that read the settings, and every first conversion in the browser waited for the second part.

The more kinds of file, from the more CAD programs, the better: a file that needs a function no recorded one
ran waits for the second part. --unseen says how many of the files would, each left out in turn with its
relatives (files whose names have the same nist part, or the same name before the last _ or -): 23 of 190
(2026-12-25).
"""
import argparse
import array
import collections
import concurrent.futures as cf
import importlib.util
import random
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
_s = importlib.util.spec_from_file_location('split_cold', HERE / 'split-cold.py')
split = importlib.util.module_from_spec(_s)
_s.loader.exec_module(split)


def relatives(f):
    m = re.search(r'(?:ctc|ftc|stc)[-_](\d+)', f.name)
    return 'nist' + m[1] if m else re.sub(r'[-_][^-_]*$', '', f.stem)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', type=Path, action='append', required=True)
    ap.add_argument('files', nargs='*', type=Path)
    ap.add_argument('--list', type=Path, help='a file of file names, one a line')
    ap.add_argument('--bin', type=Path, required=True)
    ap.add_argument('--node', default='node')
    ap.add_argument('--jobs', type=int, default=4)  # a module may take 4 GB
    ap.add_argument('--orders', type=int, default=3)
    ap.add_argument('--out', type=Path, default=HERE / 'hot-functions.txt')
    ap.add_argument('--unseen', action='store_true')
    o = ap.parse_args()
    files = o.files + ([Path(x) for x in o.list.read_text().splitlines() if x] if o.list else [])
    if not files:
        ap.error('no files')
    listed = set()
    for d in o.dir:
        listed |= record(o, d, files)
        o.unseen = False
    o.out.write_text('\n'.join(sorted(listed)) + '\n')
    print(f'{len(listed)} names in {o.out}')


def record(o, d, files):
    """the names of the functions the files run in the converter in d"""
    whole = (d / 'occt-import-js.wasm').read_bytes()
    imported, names, sizes = split.functions(whole)
    subprocess.run([o.bin / 'wasm-split', '--instrument', '-q', '--enable-multimemory', *split.FEATURES, '--in-secondary-memory',
                    d / 'occt-import-js.wasm', '-o', d / 'instr.wasm'], check=True)
    with tempfile.TemporaryDirectory() as tmp:
        def run(job):
            i, times, fs = job
            p = Path(tmp) / f'{i}.prof'
            r = subprocess.run([o.node, HERE / 'record-functions.cjs', d, p, str(times), *fs], capture_output=True, text=True)
            if r.returncode:
                raise SystemExit(f'{[f.name for f in fs][:3]}: {r.stderr[-500:]}')
            ran = array.array('I', p.read_bytes()[8:])
            return {k for k in range(len(sizes)) if ran[k]}, r.stdout.strip()

        jobs = [(i, 2, [f]) for i, f in enumerate(files)]
        for n in range(o.orders):
            jobs.append((f'order{n}', 1, random.Random(n).sample(files, len(files))))
        with cf.ThreadPoolExecutor(o.jobs) as ex:
            got = list(ex.map(run, reversed(jobs)))[::-1]  # (the long ones first)
    for (_, _, fs), (_, said) in zip(jobs, got):
        if said.split()[0] == '0':
            print('not converted:', fs[0].name)
    ran = set().union(*(s for s, _ in got))
    listed = {split.plain(names[imported + k]) for k in ran}
    alone = set().union(*(s for s, _ in got[:len(files)]))
    print(f'{d}: {len(files)} files, {len(ran)} functions ({len(ran - alone)} only in the long runs), {len(listed)} names, {sum(sizes[k] for k in ran)} bytes of {sum(sizes)}')
    if o.unseen:
        fam = collections.defaultdict(set)
        for f, (s, _) in zip(files, got):
            fam[relatives(f)] |= s
        hits = []
        for f, (s, _) in zip(files, got):
            others = set().union(*(x for k, x in fam.items() if k != relatives(f)))
            keep = split.kept({split.plain(names[imported + k]) for k in others}, [split.plain(names[imported + k]) for k in range(len(sizes))], sizes)
            left = s - keep
            if left:
                hits.append((len(left), f.name, sorted((names[imported + k] for k in left), key=len)[0][:90]))
        print(f'left out, {len(hits)} of {len(files)} need the second part:')
        for h in sorted(hits, reverse=True):
            print('  ', *h)
    return listed


if __name__ == '__main__':
    sys.exit(main())

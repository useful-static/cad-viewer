#!/usr/bin/env python3
"""OpenCascade's large constant tables, written to a side file the converter loads on first use.

The converter's WebAssembly carried tables that a conversion reads rarely or never: the approximation
matrix `VBMatrix` (AppCont, 105,000 doubles), the AdvApp2Var approximation's Fortran data (six
`AdvApp2Var_Data::Get...` blocks; the seventh, `mmcmcnp`, is not linked into the module at all) and the Jacobi polynomials' matrices and weights (PLib), and the
SJIS / GB2312 / Big5 / GBK code pages (Resource). In an emscripten build (occt.patch,
`Resource_SideTables.hxx`), they are left out of the module, and `Resource_SideTable` reads this file
(`occt-tables.bin`, beside the .wasm) the first time any of them is used, through the module's own
synchronous `readBinary(locateFile(...))`.

The values are parsed from the same sources the compiler reads: decimal literals with Python's
float() (correctly rounded, as clang's), integers exactly; comments and the braces of a
two-dimensional initialiser are skipped. --check WASM confirms the result byte for byte against a
module built WITH the tables (each table's bytes must appear in it).

File: 8 bytes magic `OCCTSIDE`, 8 bytes FNV-1a 64 of the payload (little endian), the payload (the
tables in TABLES order, each little endian, no padding: the doubles first, so every table is aligned
for its type). The FNV is printed on stdout; the module carries it (`RESOURCE_SIDE_TABLES_FNV` in
`Resource_SideTables.cxx`, which build.sh checks against this output) and refuses a file whose hash
differs.

usage: side-tables.py OCCT_SRC OUT.bin [--check WASM]
"""
import re
import struct
import sys

# (file under src/, array name, element format, element count) -- order and sizes are the module's
# (Resource_SideTables.cxx): change both together
_ADV = 'AdvApp2Var/AdvApp2Var_Data_%d.cxx'
_JAC = 'PLib/PLib_JacobiPolynomial_Data.pxx'
TABLES = [
    ('AppCont/AppCont_ContMatrices_4.cxx', 'VBMatrix', 'd', 105000),
    (_ADV % 1, 's_e_1', 'd', 1891),  # Getmlgdrtl
    (_ADV % 2, 's_e_1', 'd', 7936),  # Getmmjcobi
    (_ADV % 4, 'e_1', 'd', 5069),  # Getmmapgss
    (_ADV % 5, 'e_1', 'd', 4810),  # Getmmapgs0
    (_ADV % 6, 'e_1', 'd', 4551),  # Getmmapgs1
    (_ADV % 7, 'e_1', 'd', 4292),  # Getmmapgs2
    (_JAC, 'TransMatrix_C0', 'd', 992),
    (_JAC, 'TransMatrix_C1', 'd', 992),
    (_JAC, 'TransMatrix_C2', 'd', 992),
    (_JAC, 'WeightsDB_C0', 'd', 4761),
    (_JAC, 'WeightsDB_C1', 'd', 4505),
    (_JAC, 'WeightsDB_C2', 'd', 4249),
    (_JAC, 'WeightsDB0_C0', 'd', 49),
    (_JAC, 'WeightsDB0_C1', 'd', 46),
    (_JAC, 'WeightsDB0_C2', 'd', 43),
    ('Resource/Resource_Shiftjis.pxx', 'unisjis', 'H', 65536),
    ('Resource/Resource_Shiftjis.pxx', 'sjisuni', 'H', 65536),
    ('Resource/Resource_GB2312.pxx', 'unigb', 'H', 65536),
    ('Resource/Resource_GB2312.pxx', 'gbuni', 'H', 65536),
    ('Resource/Resource_Big5.pxx', 'big5uni', 'I', 19782),
    ('Resource/Resource_GBK.pxx', 'gbkuni', 'H', 23940),
]
MAGIC = b'OCCTSIDE'


def fnv1a64(data):
    h = 0xcbf29ce484222325
    for b in data:
        h ^= b
        h = (h * 0x100000001b3) & 0xffffffffffffffff
    return h


def table_bytes(src, path, name, fmt, count):
    text = open(f'{src}/src/{path}', encoding='latin-1').read()
    rx = re.compile(r'^[ \t]*static[^\n=;]*\b' + name + r'\s*(?:\[[^\]]*\])+\s*=\s*\{(.*?)\}\s*;', re.M | re.S)
    ms = list(rx.finditer(text))
    if len(ms) != 1:
        sys.exit(f'side-tables: {name}: {len(ms)} definitions in {path}, expected 1')
    body = re.sub(r'/\*.*?\*/', ' ', ms[0].group(1), flags=re.S)
    body = re.sub(r'//[^\n]*', ' ', body)
    body = re.sub(r'[{}]', ' ', body)
    items = [t.strip() for t in body.split(',')]
    if items and items[-1] == '':
        items.pop()
    if len(items) != count:
        sys.exit(f'side-tables: {name}: {len(items)} values, expected {count}')
    if fmt == 'd':
        vals = [float(t) for t in items]
    else:
        vals = [int(t, 0) for t in items]
        lim = 1 << (8 * struct.calcsize(fmt))
        if any(v < 0 or v >= lim for v in vals):
            sys.exit(f'side-tables: {name}: a value out of range for {fmt}')
    return struct.pack(f'<{count}{fmt}', *vals)


def leb(b, i):
    r = s = 0
    while True:
        x = b[i]
        i += 1
        r |= (x & 0x7f) << s
        s += 7
        if x < 0x80:
            return r, i


def memory_image(wasm):
    """The memory a module's active data segments initialise (a single-thread build's: zero runs are
    left out of its segments, so a table with zeros is found only in the image)."""
    img = bytearray()
    i = 8
    while i < len(wasm):
        sid = wasm[i]
        size, i = leb(wasm, i + 1)
        if sid == 11:
            cnt, j = leb(wasm, i)
            for _ in range(cnt):
                flags, j = leb(wasm, j)
                if flags not in (0, 2):
                    sys.exit('side-tables: --check: a passive data segment (a multi-core build?): '
                             'check against a single-thread one')
                if flags == 2:
                    _, j = leb(wasm, j)
                if wasm[j] != 0x41:
                    sys.exit('side-tables: --check: a data segment offset that is not i32.const')
                off, j = leb(wasm, j + 1)  # i32.const takes a signed LEB; offsets here are small and positive
                if wasm[j] != 0x0b:
                    sys.exit('side-tables: --check: unexpected data segment offset expression')
                ln, j = leb(wasm, j + 1)
                if len(img) < off + ln:
                    img.extend(b'\0' * (off + ln - len(img)))
                img[off:off + ln] = wasm[j:j + ln]
                j += ln
        i += size
    return bytes(img)


def main(argv):
    if len(argv) not in (3, 5) or argv[1] in ('-h', '--help') or (len(argv) == 5 and argv[3] != '--check'):
        print(__doc__.strip())
        return 0 if len(argv) > 1 and argv[1] in ('-h', '--help') else 2
    src, out = argv[1], argv[2]
    parts = [table_bytes(src, *t) for t in TABLES]
    payload = b''.join(parts)
    h = fnv1a64(payload)
    if len(argv) == 5:
        wasm = memory_image(open(argv[4], 'rb').read())
        for (path, name, fmt, count), b in zip(TABLES, parts):
            if wasm.find(b) < 0:
                sys.exit(f'side-tables: --check: {name} ({len(b)} bytes) is not in {argv[4]}')
            print(f'check {name}: {len(b)} bytes found in the module')
    with open(out, 'wb') as f:
        f.write(MAGIC + struct.pack('<Q', h) + payload)
    print(f'0x{h:016x}')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))

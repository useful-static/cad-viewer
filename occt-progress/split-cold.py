#!/usr/bin/env python3
"""Split a built converter in two: the functions conversions run, and the rest, read only when one is called.

    split-cold.py DIR --bin EMSDK/upstream/bin [--names hot-functions.txt]

DIR holds occt-import-js.js and .wasm linked with --profiling-funcs (build.sh does both). About half of the
converter's code is run by no file we have, and a first visitor waited for all of it. Written into DIR:
  occt-import-js.wasm   the first part: every function named in hot-functions.txt, the destructors of their
                        classes, those no larger than the stub that would stand for them, and a stub for
                        each of the others
  occt-cold.wasm        the others
  occt-import-js.js     with readCold (), which a stub calls: it reads occt-cold.wasm (as the side tables are
                        read, at once, in a worker), whose start fills the function table; the stub then
                        calls the table's entry, now the function itself
Both without their names. The code is wasm-split's, function for function: only where a function lives changes.

A second part that cannot be read, or is another build's (its custom section "pair" names the first part it
goes with), stops the converter by a trap, which no C++ handler catches: never a result without it.

wasm-split leaves an import per function of the second part, to be answered by JavaScript: 10,000 of them made
at each thread's start slowed a first conversion by a tenth. Here they are functions of the module, compiled
when called. They are named by the table alone, so no function's number changes: the one new import takes the
number of the first, whose stub goes last.
"""
import argparse
import hashlib
import re
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SMALL = 40  # bytes: a stub is about 20, and its table entry and type make up the rest
FEATURES = ['--enable-' + x for x in ('exception-handling', 'threads', 'bulk-memory', 'sign-ext', 'mutable-globals',
                                      'nontrapping-float-to-int', 'multivalue')]


def leb(b, i):
    v = s = 0
    while True:
        x = b[i]
        i += 1
        v |= (x & 127) << s
        s += 7
        if x < 128:
            return v, i


def u32(v):
    o = bytearray()
    while True:
        x, v = v & 127, v >> 7
        o.append(x | (128 if v else 0))
        if not v:
            return bytes(o)


def s32(v):
    o = bytearray()
    while True:
        x, v = v & 127, v >> 7
        if (v == 0 and not x & 64) or (v == -1 and x & 64):
            o.append(x)
            return bytes(o)
        o.append(x | 128)


def sections(b):
    """[id, content] of each section, in order"""
    if b[:8] != b'\0asm\1\0\0\0':
        raise SystemExit('not a WebAssembly module')
    out, i = [], 8
    while i < len(b):
        n, j = leb(b, i + 1)
        out.append((b[i], b[j:j + n]))
        i = j + n
    return out


def imports(m):
    """(module, name, kind, type index of a function or None, the entry's bytes) of each import"""
    n, i = leb(m, 0)
    for _ in range(n):
        at = i
        k, i = leb(m, i)
        mod, i = m[i:i + k], i + k
        k, i = leb(m, i)
        name, i = m[i:i + k], i + k
        kind, i, ty = m[i], i + 1, None
        if kind == 0:
            ty, i = leb(m, i)
        elif kind in (1, 2):  # a table (after its element type) or a memory: limits
            f, i = leb(m, i + (kind == 1))
            _, i = leb(m, i)
            i = leb(m, i)[1] if f & 1 else i
        elif kind == 3:
            i += 2
        else:
            _, i = leb(m, i + 1)
        yield mod, name, kind, ty, m[at:i]


def functions(b):
    """the names (by a function's number) and the sizes of the module's own functions, and how many it imports"""
    secs = sections(b)
    by = {k: v for k, v in secs if k}
    imported = sum(kind == 0 for _, _, kind, _, _ in imports(by[2]))
    sizes, names = [], {}
    n, i = leb(by[10], 0)
    for _ in range(n):
        k, i = leb(by[10], i)
        sizes.append(k)
        i += k
    for sid, c in secs:
        if sid or not c.startswith(b'\4name'):
            continue
        i = 5
        while i < len(c):
            part = c[i]
            k, i = leb(c, i + 1)
            end = i + k
            if part == 1:
                n, i = leb(c, i)
                for _ in range(n):
                    x, i = leb(c, i)
                    k, i = leb(c, i)
                    names[x] = c[i:i + k].decode()
                    i += k
            i = end
    return imported, names, sizes


# (one name for two functions is made two by a number, another in each build)
plain = lambda name: re.sub(r'_\d+$', '', name)


def owner(name):
    """the class a function's name is in (a template with its arguments), or None"""
    m = re.match(r'opencascade::type_instance<(\w+)>', name)
    if m:
        return m[1]
    depth, at = 0, None
    for i, c in enumerate(name):
        if c == '<':
            depth += 1
        elif c == '>':
            depth -= 1
        elif c == '(' and depth == 0:
            break
        elif c == ':' and depth == 0 and name.startswith('::', i):
            at = i
    return name[:at] if at else None


def kept(want, own, sizes):
    """the functions of the first part, by their place in own (their plain names): those of want, the destructors
    of a class want has a function of (which conversions run, and in which order, depends on the one before),
    and those a stub would not be smaller than"""
    classes = {owner(n) for n in want} - {None}
    return {k for k, size in enumerate(sizes)
            if size <= SMALL or own[k] in want or ('::~' in own[k] and owner(own[k]) in classes)}


def numbered(b, count):
    """the module with its functions named f0, f1, ...: wasm-split reads a list of names cut at each comma"""
    names = b''.join(u32(k) + u32(len(n)) + n for k, n in ((k, b'f%d' % k) for k in range(count)))
    part = u32(count) + names
    c = u32(4) + b'name' + b'\1' + u32(len(part)) + part
    out = bytearray(b[:8])
    for sid, v in sections(b):
        if sid or not v.startswith(b'\4name'):
            out += bytes([sid]) + u32(len(v)) + v
    return bytes(out) + b'\0' + u32(len(c)) + c


def stubs(b):
    """the first part with wasm-split's every import placeholder.SLOT a function: readCold (), then SLOT again"""
    secs = sections(b)
    sec = {k: v for k, v in secs if k}
    types, t = [], sec[1]
    n, i = leb(t, 0)
    for _ in range(n):
        if t[i] != 0x60:
            raise SystemExit('a type that is not a function')
        a, i = leb(t, i + 1)
        i += a
        r, i = leb(t, i)
        i += r
        types.append((a, r))
    keep, slots, funcs = [], [], 0
    for mod, name, kind, ty, entry in imports(sec[2]):
        if kind == 0 and mod == b'placeholder':
            slots.append((int(name), ty))
            continue
        if kind == 0:
            if slots:
                raise SystemExit('a placeholder is not among the last imports')
            funcs += 1
        keep.append(entry)
    count = len(slots)
    keep.append(u32(4) + b'cold' + u32(4) + b'read' + b'\0' + u32(types.index((0, 0))))
    defined, i = leb(sec[3], 0)
    last = funcs + count + defined

    def body(slot, ty):
        c = (b'\0\x10' + u32(funcs) + b''.join(b'\x20' + u32(a) for a in range(types[ty][0]))
             + b'\x41' + s32(slot) + b'\x11' + u32(ty) + b'\0\x0b')
        return u32(len(c)) + c

    bodies, at = leb(sec[10], 0)
    if bodies != defined:
        raise SystemExit('functions and bodies differ')
    new = {
        2: u32(len(keep)) + b''.join(keep),
        3: u32(defined + count) + b''.join(u32(ty) for _, ty in slots[1:]) + sec[3][i:] + u32(slots[0][1]),
        10: u32(defined + count) + b''.join(body(*x) for x in slots[1:]) + sec[10][at:] + body(*slots[0]),
    }
    # the table: each slot must hold the placeholder of its own number
    named = {funcs + k: slot for k, (slot, _) in enumerate(slots)}
    e, out, seen = sec[9], bytearray(), 0
    n, i = leb(e, 0)
    out += u32(n)
    for _ in range(n):
        if e[i] != 0 or e[i + 1] != 0x41:
            raise SystemExit('an element segment not of the plain kind')
        base, k = leb(e, i + 2)
        if e[k] != 0x0b or e[k - 1] & 64:
            raise SystemExit('an element segment at no plain place')
        out += e[i:k + 1]
        cnt, i = leb(e, k + 1)
        out += u32(cnt)
        for q in range(cnt):
            x, i = leb(e, i)
            if x in named:
                if named[x] != base + q:
                    raise SystemExit(f'slot {base + q} holds the placeholder of {named[x]}')
                seen += 1
                x = last if x == funcs else x
            out += u32(x)
    if seen != count:
        raise SystemExit(f'{count} placeholders, {seen} in the table')
    new[9] = bytes(out)
    n, i = leb(sec[7], 0)
    for _ in range(n):
        k, i = leb(sec[7], i)
        kind, (x, i) = sec[7][i + k], leb(sec[7], i + k + 1)
        if kind == 0 and x in named:
            raise SystemExit('a placeholder is exported')
    out = bytearray(b[:8])
    for k, v in secs:
        v = new.get(k, v)
        out += bytes([k]) + u32(len(v)) + v
    return bytes(out), count


def loader(js, pair):
    """the module's script, answering the import cold.read"""
    def sub(a, b):
        nonlocal js
        if js.count(a) != 1:
            raise SystemExit(f'occt-import-js.js: {js.count(a)} of {a!r}, not one')
        js = js.replace(a, b)
    sub('return{a:wasmImports}}', 'return{a:wasmImports,cold:{read:readCold}}}'
        'var coldExports,coldRead=false;function readCold(){if(coldRead)return;try{'
        'var m=new WebAssembly.Module(readBinary(locateFile("occt-cold.wasm")));'
        f'var p=WebAssembly.Module.customSections(m,"pair")[0];if(!p||String.fromCharCode(...new Uint8Array(p))!="{pair}")throw"another build\'s";'
        'new WebAssembly.Instance(m,{primary:coldExports})'
        '}catch(e){err("occt-cold.wasm could not be read: "+e);abort("occt-cold.wasm could not be read")}coldRead=true}')
    # (the exports as the engine gives them: the script wraps some of its own)
    sub('function receiveInstance(instance,module){', 'function receiveInstance(instance,module){coldExports=instance.exports;')
    return js


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dir', type=Path)
    ap.add_argument('--bin', type=Path, required=True)
    ap.add_argument('--names', type=Path, default=HERE / 'hot-functions.txt')
    o = ap.parse_args()
    wasm, cold, script = o.dir / 'occt-import-js.wasm', o.dir / 'occt-cold.wasm', o.dir / 'occt-import-js.js'
    whole = wasm.read_bytes()
    imported, names, sizes = functions(whole)
    if len(names) < len(sizes):
        raise SystemExit(f'{wasm} has names for {len(names)} of {len(sizes)} functions: link it with --profiling-funcs')
    want = set(o.names.read_text().splitlines())
    own = [plain(names[imported + k]) for k in range(len(sizes))]
    hot = sorted(kept(want, own, sizes))
    gone = want - set(own)
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        (t / '0').write_bytes(numbered(whole, imported + len(sizes)))
        (t / 'keep').write_text('\n'.join(f'f{imported + k}' for k in hot) + '\n')
        r = subprocess.run([o.bin / 'wasm-split', '--split', '-q', *FEATURES, t / '0', f'--keep-funcs=@{t / "keep"}', '-o1', t / '1', '-o2', t / '2'],
                           capture_output=True, text=True)
        if r.returncode:
            raise SystemExit('wasm-split: ' + r.stderr[:800])
        defined = len(functions((t / '1').read_bytes())[2])
        if defined < len(hot):
            raise SystemExit(f'wasm-split kept {defined} functions, not the {len(hot)} asked for')
        first, count = stubs((t / '1').read_bytes())
        second = (t / '2').read_bytes()
    left = sum(kind == 0 for _, _, kind, _, _ in imports(dict(sections(second))[2]))
    pair = hashlib.sha256(first).hexdigest()[:16]
    mark = u32(4) + b'pair' + pair.encode()
    js = loader(script.read_text(), pair)
    wasm.write_bytes(first)
    cold.write_bytes(second + b'\0' + u32(len(mark)) + mark)
    script.write_text(js)
    print(f'{len(hot)} of {len(own)} functions in the first part ({len(gone)} names of the list are not in this build), {count} stubs; '
          f'the second part calls {left} of the first\n'
          f'{len(whole)} bytes -> {len(first)} and {cold.stat().st_size}')


if __name__ == '__main__':
    sys.exit(main())

#!/usr/bin/env python3
"""List the English the page shows, for translation (README "Languages").

Writes i18n/strings.json: every key js/i18n.js looks up, from
  - index.html, by js/i18n.js's own rules (an attribute a person reads; a block
    of text and inline elements as one key, its inline elements as bare tags;
    else each text node), the ui-checks `i18n` check holding the two equal;
  - the labels the code sets (js/*.js): a quoted literal on a line that sets
    textContent, title, aria-label or placeholder, or makes an Option.
Each key with where it was found. Idempotent; prints the count and what changed.

    python3 i18n-extract.py            write i18n/strings.json
    python3 i18n-extract.py --check    exit 1 if i18n/strings.json is not current
    python3 i18n-extract.py --self-test
"""
import argparse
import importlib.util
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / 'i18n' / 'strings.json'

# (js/i18n.js's sets, kept equal by the ui-checks `i18n` check)
INLINE = {'a', 'abbr', 'b', 'br', 'code', 'em', 'i', 'kbd', 'small', 'span', 'strong', 'sub', 'sup'}
SKIP = {'script', 'style', 'svg', 'kbd', 'code', 'textarea', 'noscript', 'template', 'canvas', 'meta', 'link'}
ATTRS = ['title', 'aria-label', 'placeholder', 'alt']
LIVE = {'hover', 'status', 'announce', 'treenone', 'secval', 'model', 'backend', 'gfxnote', 'arsay'}
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'}


def norm(s):
    return re.sub(r'\s+', ' ', s).strip()


def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


class El:
    def __init__(self, tag, attrs, parent):
        self.tag, self.attrs, self.parent, self.kids = tag, dict(attrs), parent, []

    def text(self):
        return ''.join(k if isinstance(k, str) else ('' if isinstance(k, Comment) else k.text()) for k in self.kids)


class Comment:
    pass


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = El('#root', [], None)
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        el = El(tag, [(k, v or '') for k, v in attrs], self.cur)
        self.cur.kids.append(el)
        if tag not in VOID:
            self.cur = el

    def handle_startendtag(self, tag, attrs):
        self.cur.kids.append(El(tag, [(k, v or '') for k, v in attrs], self.cur))

    def handle_endtag(self, tag):
        e = self.cur
        while e is not self.root and e.tag != tag:
            e = e.parent
        if e is not self.root:
            self.cur = e.parent

    def handle_data(self, data):
        # (adjacent text is one node, as in the DOM)
        if self.cur.kids and isinstance(self.cur.kids[-1], str):
            self.cur.kids[-1] += data
        else:
            self.cur.kids.append(data)

    def handle_comment(self, data):
        self.cur.kids.append(Comment())


def skipped(el):
    return el.tag in SKIP or el.attrs.get('translate') == 'no' or el.attrs.get('id') in LIVE


def block_key(el):
    own = inline = False
    out = ''
    for k in el.kids:
        if isinstance(k, str):
            own = own or bool(k.strip())
            out += esc(k)
        elif isinstance(k, El):
            if k.tag not in INLINE or k.attrs.get('id') or k.attrs.get('translate') == 'no' or any(isinstance(c, El) for c in k.kids):
                return None
            inline = True
            out += '<br>' if k.tag == 'br' else f'<{k.tag}>{esc(k.text())}</{k.tag}>'
    return norm(out) if own and inline else None


def page_units(text):
    t = Tree()
    t.feed(text)
    out = []

    def walk(el):
        if el.tag != '#root' and skipped(el):
            return
        for a in ATTRS:
            v = el.attrs.get(a)
            if v and norm(v):
                out.append(norm(v))
        b = block_key(el) if el.tag != '#root' else None
        if b:
            out.append(b)
            return
        for k in el.kids:
            if isinstance(k, El):
                walk(k)
            elif isinstance(k, str) and k.strip() and el.tag != '#root':
                out.append(norm(k))
    walk(t.root)
    return out


# (a line whose words reach the page by way of a variable says so: `// (i18n)`)
SETTER = re.compile(r"\.textContent\s*=|\.title\s*=|'aria-label'|\.placeholder\s*=|new Option\(|// \(i18n\)")
LITERAL = re.compile(r"'((?:[^'\\\n]|\\.)*)'|`([^`$\n]*)`")


def code_units(src):
    out = []
    for line in src.splitlines():
        if line.lstrip().startswith('//') or not SETTER.search(line):
            continue
        line = re.sub(r'\s//\s.*$', '', line)  # (a trailing comment: its apostrophes are not quotes)
        if not line.strip():
            continue
        for m in LITERAL.finditer(line):
            s = m.group(1) if m.group(1) is not None else m.group(2)
            s = s.replace("\\'", "'")
            # (not a selector, an attribute name or an escape)
            # (nor a piece of a template literal the quotes were paired across)
            if '\\' in s or not re.search(r'[A-Za-z]', s) or s in ATTRS or s[:1] in '#.[:' or '${' in s or '}' in s:
                continue
            # (a label, not an id or a key: a word with a capital, or more than one word)
            if ' ' in s.strip() or re.match(r'^[A-Z]', s) or s.endswith('…'):
                out.append(norm(s))
    return out


CALL = re.compile(r"(?<![\w.$])(t|tr|add|addMore|tell|tellReady|announce)\(")
LOOKED_UP = ('t', 'tr', 'add', 'addMore')  # (add / addMore: main.js fillInfo's rows, each name through t())
KEY_LITERAL = re.compile(r"(===|!==|==|!=)?\s*'((?:[^'\\\n]|\\.)*)'")


def first_arg(src, i):
    """The source text of the first argument of the call whose '(' is at src[i-1]."""
    depth, j, q = 0, i, None
    while j < len(src):
        c = src[j]
        if q:
            if c == '\\':
                j += 1
            elif c == q:
                q = None
        elif c in '\'"`':
            q = c
        elif c in '([{':
            depth += 1
        elif c in ')]}':
            if depth == 0:
                break
            depth -= 1
        elif c == ',' and depth == 0:
            break
        j += 1
    return src[i:j]


def top_level(arg):
    """arg with every bracketed part blanked (quotes respected): a call nested in it has its own
    keys, found at its own '('."""
    out, depth, q, j = [], 0, None, 0
    while j < len(arg):
        c = arg[j]
        keep = depth == 0
        if q:
            if c == '\\':
                if keep:
                    out.append(arg[j:j + 2])
                j += 2
                continue
            if c == q:
                q = None
        elif c in '\'"`':
            q = c
        elif c in '([{':
            depth += 1
            keep = False
        elif c in ')]}':
            depth -= 1
            keep = False
        if keep:
            out.append(c)
        j += 1
    return ''.join(out)


def call_units(src):
    """The keys js/lang.js t() looks up: each literal in a t('...') / tr('...') first argument (a
    ternary's every branch; not a value it is compared with), in a module that imports t; and the
    fixed sentences told (tell / tellReady / announce: main.js looks them up as it says them)."""
    # (comments out: a whole-line one, and a trailing one -- " // (...)", whose apostrophes would
    # pair with code's quotes; a URL's "://" has no space before it)
    src = '\n'.join(re.sub(r'\s//\s.*$', '', ln) for ln in src.splitlines() if not ln.lstrip().startswith('//'))
    has_t = "from './lang.js'" in src
    out = []
    for m in CALL.finditer(src):
        if m.group(1) in LOOKED_UP and not has_t:
            continue
        arg = top_level(first_arg(src, m.end()))
        if m.group(1) not in LOOKED_UP and ('`' in arg or '+' in arg):
            continue  # (a sentence with a value in it is t()'s, with blanks)
        for k in KEY_LITERAL.finditer(arg):
            s = k.group(2).replace("\\'", "'")
            if k.group(1) or '\\' in s or not re.search(r'[A-Za-z]', s):
                continue
            out.append(norm(s))
    return out


def public_index(text):
    """index.html as cad.place serves it (export-public.py's replacements: the product named
    cad.place there), or None in a copy without the exporter -- the public copy, already that."""
    exp = HERE / 'export-public.py'
    if not exp.exists():
        return None
    spec = importlib.util.spec_from_file_location('export_public', exp)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    for old, new in m.REPL:
        text = text.replace(old, new)
    return text


def harvest(read=None, js=None, public=True):
    """{key: [where]}. read(rel) -> a file's text (the tree here by default; export-public.py passes
    its exported text); js: the js/ files to read; public: also index.html as cad.place has it."""
    read = read or (lambda rel: (HERE / rel).read_text())
    js = js if js is not None else [f'js/{f.name}' for f in sorted((HERE / 'js').glob('*.js'))]
    keys = {}
    page = read('index.html')
    pages = [('index.html', page)]
    pub = public_index(page) if public else None
    if pub and pub != page:
        pages.append(('index.html (cad.place)', pub))
    for where, text in pages:
        for k in page_units(text):
            keys.setdefault(k, set()).add(where)
    for rel in js:
        if rel == 'js/i18n.js':
            continue
        text = read(rel)
        for k in code_units(text) + call_units(text):
            keys.setdefault(k, set()).add(rel)
    return {k: sorted(v) for k, v in sorted(keys.items()) if k}


def dump(keys):
    return json.dumps(keys, ensure_ascii=False, indent=1) + '\n'


def self_test():
    page = '''<html><head><title>CAD viewer</title></head><body>
      <button title="Open a file" aria-label="Open">Open…</button>
      <p>Drag to turn, <kbd>Shift</kbd>-drag to pan.</p>
      <p>Two <!-- c --> nodes</p>
      <div><span id="x">dynamic</span> and more</div>
      <span id="hover">a note</span><code>main.js</code><p translate="no">CAD</p>
      <script>var a = "x";</script><svg><text>no</text></svg>
      <p>A &amp; B</p></body></html>'''
    got = page_units(page)
    want = ['CAD viewer', 'Open a file', 'Open', 'Open…', 'Drag to turn, <kbd>Shift</kbd>-drag to pan.', 'Two', 'nodes',
            'dynamic', 'and more', 'A & B']
    assert got == want, got
    # (the plain text node keeps the character; a block key escapes it -- as js/i18n.js does)
    assert page_units('<p>A & B</p>') == ['A & B']
    assert page_units('<p>A & <b>B</b></p>') == ['A &amp; <b>B</b>']
    code = '''b.textContent = on ? 'Exit full screen' : 'Full screen';
  el.title = `Grid: on`;
  x.setAttribute('aria-label', 'Close');
  // b.textContent = 'commented out'
  sel.add(new Option('Light', 'light'));
  y.textContent = `${n} parts`;
  z.textContent = 'none';
  const words = on ? 'Leave it' : 'Enter it'; // (i18n)
  const id = on ? 'Not words' : 'Nor these';'''
    got = code_units(code)
    assert got == ['Exit full screen', 'Full screen', 'Grid: on', 'Close', 'Light', 'Leave it', 'Enter it'], got
    calls = '''import { t } from './lang.js';
  a.title = t(n === 1 ? '{n} body' : '{n} bodies', { n: fmt(n) });
  b = t(side === 'above' ? 'none above' : 'none below');
  // t('commented out')
  tell('the view is fitted', 1500, 'fitted, said');
  tell(`${x} is gone`);
  announce(t('{name}: done', { name, why: f('inner') }));
  c = split('not a key');
  d = t(k); // (a row's name in the page's language)
  announce('theme: ' + mode);
  addMore('triangles', fmtInt(n)); s.add('not a row');'''
    got = call_units(calls)
    assert got == ['{n} body', '{n} bodies', 'none above', 'none below', 'the view is fitted', '{name}: done', 'triangles'], got
    assert call_units("x = t('no import here');") == []
    print('self-test: 4 arms passed')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--check', action='store_true', help='exit 1 if i18n/strings.json is not current')
    ap.add_argument('--self-test', action='store_true')
    a = ap.parse_args()
    if a.self_test:
        self_test()
        return 0
    keys = harvest()
    text = dump(keys)
    old = OUT.read_text() if OUT.exists() else ''
    before = set(json.loads(old)) if old else set()
    added, gone = sorted(set(keys) - before), sorted(before - set(keys))
    if a.check:
        if old != text:
            print(f'i18n/strings.json is not current: {len(added)} new, {len(gone)} gone; run python3 i18n-extract.py')
            return 1
        print(f'i18n/strings.json current: {len(keys)} strings')
        return 0
    OUT.parent.mkdir(exist_ok=True)
    if old != text:
        OUT.write_text(text)
    print(f'{len(keys)} strings ({len(added)} new, {len(gone)} gone)')
    return 0


if __name__ == '__main__':
    sys.exit(main())

"""List interface strings that have no Arabic translation yet.

Usage (from the repository root):  python tools/smsm/i18n_coverage.py
Run it after merging an upstream update; translate every line it prints in
electron/locales/ar.js (keep {0}, {1} … placeholders), then run it again.
"""
import json
import os
import re
import sys
from html.parser import HTMLParser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'electron')


def arabic_keys():
    keys = set()
    for line in open(os.path.join(ROOT, 'locales', 'ar.js'), encoding='utf-8'):
        m = re.match(r'\s*("(?:[^"\\]|\\.)*")\s*:\s*"(?:[^"\\]|\\.)*",\s*$', line)
        if m:
            keys.add(json.loads(m.group(1)))
    return keys


def html_strings(keys):
    missing = set()

    class Parser(HTMLParser):
        def __init__(self):
            super().__init__()
            self.stack, self.skip = [], 0

        def handle_starttag(self, tag, attrs):
            d = dict(attrs)
            skip = tag in ('script', 'style', 'textarea') or 'data-i18n-skip' in d
            if tag not in ('br', 'img', 'input', 'meta', 'link', 'source', 'hr', 'wbr'):
                self.stack.append(skip)
                self.skip += skip
            if self.skip or skip:
                return
            for attr in ('placeholder', 'title', 'aria-label', 'alt'):
                value = d.get(attr)
                if value and value not in keys and re.search('[A-Za-z]{3}', value):
                    missing.add(value)

        def handle_endtag(self, tag):
            if self.stack and tag not in ('br', 'img', 'input'):
                self.skip -= self.stack.pop()

        def handle_data(self, data):
            text = data.strip()
            if text and not self.skip and text not in keys and re.search('[A-Za-z]{3}', text):
                missing.add(text)

    Parser().feed(open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read())
    return missing


def template_key(body):
    out, i, n = [], 0, 0
    while i < len(body):
        if body.startswith('${', i):
            j, depth = i + 2, 1
            while depth and j < len(body):
                depth += {'{': 1, '}': -1}.get(body[j], 0)
                j += 1
            out.append('{%d}' % n)
            n += 1
            i = j
        else:
            out.append(body[i])
            i += 1
    return ''.join(out)


def code_strings(keys):
    missing = set()
    for name in sorted(os.listdir(ROOT)):
        if not name.endswith(('.js', '.cjs')) or name in ('i18n.js',) or name.startswith('_'):
            continue
        src = open(os.path.join(ROOT, name), encoding='utf-8').read()
        for m in re.finditer(r"(?:uiText|i18n\.t)\(\s*'((?:[^'\\]|\\.)*)'\s*\)", src):
            key = m.group(1).replace("\\'", "'")
            if key not in keys:
                missing.add(key)
        for m in re.finditer(r"(?:uiText|i18n\.t)`((?:[^`\\]|\\.)*)`", src):
            key = template_key(m.group(1)).replace('\\n', '\n')
            if key not in keys and re.search('[A-Za-z]{3}', key):
                missing.add(key)
    return missing


def main():
    keys = arabic_keys()
    missing = sorted(html_strings(keys) | code_strings(keys))
    # Brand text and nested-template fragments are intentionally untranslated.
    ignore = {'Save PS5 SMSM', 'Save PS5', 'SMSM', 'Garlic', 'GarlicTransfer', 'PPSA12345', 'http://127.0.0.1:7890',
              'Authorized{0}', '{0}: {1} save file(s){2}'}
    missing = [m for m in missing if m not in ignore]
    for text in missing:
        print(json.dumps(text, ensure_ascii=False))
    print(f'{len(keys)} translated, {len(missing)} missing', file=sys.stderr)
    return 1 if missing else 0


if __name__ == '__main__':
    sys.exit(main())

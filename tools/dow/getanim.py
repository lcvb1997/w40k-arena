import struct, sys, os
ANALYSIS = r'C:\Users\lcvb2\tools\dow-analysis'   # .whm extraídos do SGA (ver ext.py)
_cache = {}
def load(src):
    if src not in _cache:
        _cache[src] = open(os.path.join(ANALYSIS, src + '.whm'), 'rb').read()
    return _cache[src]

def chunks(d, o, end):
    while o + 20 <= end:
        t, i, v, sz, nl = struct.unpack_from('<4s4sIII', d, o)
        name = d[o+20:o+20+nl].rstrip(b'\0').decode('latin1'); body = o + 20 + nl
        yield t, i, name, body, sz
        o = body + sz

def names(src='space_marine'):
    d = load(src)
    for t, i, n, b, sz in chunks(d, 0x18, len(d)):
        if i == b'RSGM':
            return [n2 for t2, i2, n2, b2, s2 in chunks(d, b, b + sz) if i2 == b'ANIM']

def find(n, src='space_marine'):
    d = load(src)
    for t, i, name, body, sz in chunks(d, 0x18, len(d)):
        if t == b'FOLD' and i == b'RSGM':
            for t2, i2, n2, b2, s2 in chunks(d, body, body + sz):
                if i2 == b'ANIM' and n2 == n:
                    for t3, i3, n3, b3, s3 in chunks(d, b2, b2 + s2):
                        if i3 == b'DATA': return d[b3:b3+s3]

if __name__ == '__main__':
    a = find(sys.argv[1]); print(len(a))
    for k in range(0, min(len(a), int(sys.argv[2]) if len(sys.argv) > 2 else 256), 16):
        print('%04x' % k, a[k:k+16].hex(' '))

"""Reads the columns it is asked for out of a Parquet file, piece by piece, without fetching the rest of it.

  t = Table(get, size)               get(start, stop) gives those bytes of the file; size is its length
  t.rows, len(t.groups)              how many rows there are, and in how many groups they lie
  t.read(0, ["title", "place"])      {"title": [...], "place": [...]} of the first group, None where a value is missing

Flat columns only, in the forms open data comes in: pages of version 1 and 2, packed with zstd, gzip, snappy or not at all, plain values,
dictionaries and deltas. A file that says something it cannot mean (more values than rows, a page of a gigabyte) is a ValueError.
zstd needs the package zstandard, unless Python brings it along (3.14).
It comes from Scrape Studio (engine/parquet.py), the team's own scraper, with its tests (tests/test_open_list.py).
"""
import struct
import zlib

TAIL = 65_536              # read at once from the end of the file: the table of contents, most of the time
GAP = 262_144              # columns that lie no further apart come in one piece
PAGE = 64_000_000          # bytes of one page, unpacked
ROWS = 2_000_000           # in one group: open data comes in groups of some ten thousand
BOOL, INT32, INT64, FLOAT, DOUBLE, BYTES, FIXED = 0, 1, 2, 4, 5, 6, 7


# ---- the table of contents is written in Thrift's compact form ----
class _Thrift:
    def __init__(self, data, at=0):
        self.b, self.p = data, at

    def byte(self):
        v = self.b[self.p]
        self.p += 1
        return v

    def var(self):
        out = shift = 0
        while True:
            c = self.byte()
            out |= (c & 127) << shift
            if c < 128:
                return out
            shift += 7
            if shift > 70:
                raise ValueError("a number without an end")

    def zig(self):
        v = self.var()
        return (v >> 1) ^ -(v & 1)

    def value(self, kind, deep=0):
        if deep > 24:
            raise ValueError("nested too deep")
        if kind in (1, 2):
            return kind == 1
        if kind == 3:
            return self.byte()
        if kind in (4, 5, 6):
            return self.zig()
        if kind == 7:
            v = struct.unpack_from("<d", self.b, self.p)[0]
            self.p += 8
            return v
        if kind == 8:
            n = self.var()
            v = bytes(self.b[self.p:self.p + n])
            self.p += n
            return v
        if kind in (9, 10):
            head = self.byte()
            n, of = head >> 4, head & 15
            if n == 15:
                n = self.var()
            if n > len(self.b):
                raise ValueError("a list longer than the file")
            return [self.byte() == 1 if of in (1, 2) else self.value(of, deep + 1) for _ in range(n)]
        if kind == 11:
            n = self.var()
            of = self.byte() if n else 0
            if n > len(self.b):
                raise ValueError("a map longer than the file")
            return {repr(self.value(of >> 4, deep + 1)): self.value(of & 15, deep + 1) for _ in range(n)}
        if kind == 12:
            return self.struct(deep + 1)
        raise ValueError(f"Thrift type {kind}")

    def struct(self, deep=0):
        out, last = {}, 0
        while True:
            head = self.byte()
            if head == 0:
                return out
            last = last + (head >> 4) if head >> 4 else self.zig()
            out[last] = self.value(head & 15, deep)


# ---- unpacking ----
def _zstd(data, size):
    try:
        from compression import zstd
        return zstd.ZstdDecompressor().decompress(data, size + 1)
    except ImportError:
        pass
    try:
        import zstandard
    except ImportError:
        raise ImportError("zstandard is missing on this computer: pip install -r requirements.txt") from None
    if zstandard.frame_content_size(data) not in (-1, size):          # what it says itself counts more than max_output_size
        raise ValueError("a page of another size than it says")
    return zstandard.ZstdDecompressor().decompress(data, max_output_size=max(size, 1))


def _snappy(data, size):
    t = _Thrift(data)
    if t.var() != size:
        raise ValueError("a page of another size than it says")
    p, out = t.p, bytearray()
    while p < len(data) and len(out) <= size:
        c = data[p]
        p, kind = p + 1, c & 3
        if kind == 0:
            n = c >> 2
            if n >= 60:
                w = n - 59
                n = int.from_bytes(data[p:p + w], "little")
                p += w
            out += data[p:p + n + 1]
            p += n + 1
            continue
        if kind == 1:
            n, back = ((c >> 2) & 7) + 4, ((c >> 5) << 8) | data[p]
            p += 1
        else:
            w = 2 if kind == 2 else 4
            n, back = (c >> 2) + 1, int.from_bytes(data[p:p + w], "little")
            p += w
        at = len(out) - back
        if at < 0 or not back:
            raise ValueError("a copy of something that is not there")
        if back >= n:
            out += out[at:at + n]
        else:
            out += (bytes(out[at:]) * (n // back + 1))[:n]
    return bytes(out)


def _unpack(codec, data, size):
    if not 0 <= size <= PAGE:
        raise ValueError(f"a page of {size} bytes")
    out = data if codec == 0 else _snappy(data, size) if codec == 1 else zlib.decompressobj(47).decompress(data, PAGE) if codec == 2 else _zstd(data, size) if codec == 6 else None
    if out is None:
        raise ValueError(f"packed in a way that is not read here ({codec})")
    if len(out) != size:
        raise ValueError("a page of another size than it says")
    return out


# ---- values ----
def _runs(b, p, end, width, n):
    """n small numbers, written as runs of one value and as packed bits."""
    out, w, t, mask = [], (width + 7) // 8, _Thrift(b, p), (1 << width) - 1
    while len(out) < n and t.p < end:
        head = t.var()
        if not head & 1:
            v = int.from_bytes(b[t.p:t.p + w], "little")
            t.p += w
            out += [v] * min(head >> 1, n - len(out))
        elif not width:
            out += [0] * min((head >> 1) * 8, n - len(out))
        else:
            for _ in range(head >> 1):
                if len(out) >= n or t.p >= end:
                    break
                x = int.from_bytes(b[t.p:t.p + width], "little")
                t.p += width
                out += [(x >> width * i) & mask for i in range(8)]
    if len(out) < n:
        raise ValueError("fewer values than it says")
    return out[:n]


def _deltas(b, p, most):
    """(numbers written as steps from one to the next, where they end)"""
    t = _Thrift(b, p)
    block, minis, total, first = t.var(), t.var(), t.var(), t.zig()
    if not minis or block % minis or block > 8192 or total > most:
        raise ValueError("deltas that make no sense")
    out, per = [first] if total else [], block // minis
    while len(out) < total:
        low, widths = t.zig(), [t.byte() for _ in range(minis)]
        if max(widths) > 64:
            raise ValueError("deltas that make no sense")
        for w in widths:
            if len(out) >= total:
                break
            n = per * w // 8
            x, mask = int.from_bytes(b[t.p:t.p + n], "little"), (1 << w) - 1
            t.p += n
            for i in range(min(per, total - len(out))):
                out.append(out[-1] + low + ((x >> w * i) & mask))
    return out, t.p


def _plain(b, p, kind, n, size=0):
    if kind == BOOL:
        return [bool(b[p + (i >> 3)] >> (i & 7) & 1) for i in range(n)]
    if kind in (INT32, INT64, FLOAT, DOUBLE):
        return list(struct.unpack_from(f"<{n}{ {INT32: 'i', INT64: 'q', FLOAT: 'f', DOUBLE: 'd'}[kind]}", b, p))
    if kind == FIXED:
        if n * size > len(b) - p or size < 1:
            raise ValueError("more values than the page holds")
        return [bytes(b[p + i * size:p + (i + 1) * size]) for i in range(n)]
    if kind != BYTES:
        raise ValueError(f"values of type {kind}")
    out = []
    for _ in range(n):
        size = int.from_bytes(b[p:p + 4], "little")
        p += 4 + size
        if p > len(b):
            raise ValueError("a text that goes past its page")
        out.append(bytes(b[p - size:p]))
    return out


def _values(b, p, how, kind, n, words, size):
    """n values of one page."""
    if not n:
        return []
    if how == 0:
        return _plain(b, p, kind, n, size)
    if how in (2, 8):          # numbers of the words in the dictionary
        return [words[i] for i in _runs(b, p + 1, len(b), b[p], n)]
    if how == 3 and kind == BOOL:
        return [bool(x) for x in _runs(b, p + 4, len(b), 1, n)]
    if how == 5:
        return _deltas(b, p, n)[0]
    if how in (6, 7):          # texts by their lengths, or by what they share with the text before
        shared, p = _deltas(b, p, n) if how == 7 else ([0] * n, p)
        lengths, p = _deltas(b, p, n)
        out, last, total = [], b"", 0
        for same, size in zip(shared, lengths):
            last = last[:same] + bytes(b[p:p + size])
            p, total = p + size, total + len(last)
            if total > PAGE or size < 0 or same < 0:
                raise ValueError("texts longer than a page")
            out.append(last)
        return out
    raise ValueError(f"written in a way that is not read here ({how})")


class Table:
    def __init__(self, get, size):
        try:
            tail = get(max(0, size - TAIL), size)
            if tail[-4:] != b"PAR1":
                raise ValueError("no Parquet file")
            n = int.from_bytes(tail[-8:-4], "little")
            if n + 8 > size:
                raise ValueError("a table of contents longer than the file")
            meta = _Thrift(tail[-8 - n:-8] if n + 8 <= len(tail) else get(size - 8 - n, size - 8)).struct()
            self.get, self.rows = get, meta[3]
            self.leaf = {e[4].decode(): e for e in meta[2] if not e.get(5)}
            self.groups = [{"rows": g[3], "columns": {".".join(k.decode() for k in c[3][3]): c[3] for c in g[1]}} for g in meta[4]]
            if any(not 0 <= g["rows"] <= ROWS for g in self.groups):
                raise ValueError("a group of more rows than are read at once")
        except (IndexError, KeyError, struct.error, RecursionError, UnicodeDecodeError, AttributeError, TypeError) as e:
            raise ValueError(f"no Parquet file that can be read here ({e.__class__.__name__})") from None

    def _where(self, column):
        a = min(v for v in (column.get(11), column[9]) if v)
        return a, a + column[7]

    def read(self, group, names):
        """The values of these columns in one group of rows: {name: [values]}. A name the file does not have gives None for every row."""
        g, out, pieces = self.groups[group], {}, []
        for a, b, name in sorted((*self._where(g["columns"][n]), n) for n in names if n in g["columns"]):
            if pieces and a - pieces[-1][1] <= GAP:
                pieces[-1][1] = max(b, pieces[-1][1])
                pieces[-1][2].append((a, b, name))
            else:
                pieces.append([a, b, [(a, b, name)]])
        for start, stop, columns in pieces:
            data = memoryview(self.get(start, stop))
            for a, b, name in columns:
                try:
                    out[name] = self._column(g["columns"][name], self.leaf[name.split(".")[-1]], bytes(data[a - start:b - start]), g["rows"])
                except (IndexError, KeyError, struct.error, zlib.error, TypeError) as e:
                    raise ValueError(f"the column {name} cannot be read ({e.__class__.__name__})") from None
        return {n: out.get(n) or [None] * g["rows"] for n in names}

    def _column(self, meta, leaf, b, rows):
        kind, codec, maybe, size, p, out, words = meta[1], meta[4], leaf.get(3) == 1, leaf.get(2, 0), 0, [], []
        while p < len(b) and len(out) < rows:
            t = _Thrift(b, p)
            head = t.struct()
            body = b[t.p:t.p + head[3]]
            p = t.p + head[3]
            if head[1] == 2:          # the dictionary
                words = _plain(_unpack(codec, body, head[2]), 0, kind, head[7][1], size)
                continue
            if head[1] == 0:
                n, how = head[5][1], head[5][2]
                if not 0 <= n <= rows - len(out):
                    raise ValueError("more values than rows")
                body, at = _unpack(codec, body, head[2]), 0
                if maybe:
                    at = 4 + int.from_bytes(body[:4], "little")
                here = _runs(body, 4, at, 1, n) if maybe else None
            elif head[1] == 3:
                n, how, defs, reps = head[8][1], head[8][4], head[8][5], head[8][6]
                if not 0 <= n <= rows - len(out):
                    raise ValueError("more values than rows")
                here, at = _runs(body, reps, reps + defs, 1, n) if maybe else None, 0
                rest = body[reps + defs:]
                body = _unpack(codec, rest, head[2] - reps - defs) if head[8].get(7, True) else rest
            else:
                continue
            got = _values(body, at, how, kind, sum(here) if maybe else n, words, size)
            if maybe and len(got) < n:
                it = iter(got)
                got = [next(it) if x else None for x in here]
            out += got
        if len(out) != rows:
            raise ValueError("fewer values than rows")
        return [x.decode("utf-8", "replace") if x is not None else None for x in out] if kind == BYTES else out

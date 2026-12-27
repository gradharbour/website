"""A tiny Parquet writer for the tests (from Scrape Studio): flat columns of texts, whole numbers and yes/no, in the forms gradharbour/parquet.py reads."""
import struct
import zlib

CODEC = {"none": 0, "snappy": 1, "gzip": 2, "zstd": 6}


def var(n):
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    return bytes(out + bytes([n]))


def zig(n):
    return var(n * 2 if n >= 0 else -n * 2 - 1)


def _one(kind, v):
    if kind == "list":
        of, items = v
        code = {"int": 5, "bytes": 8, "record": 12}[of]
        return (bytes([len(items) << 4 | code]) if len(items) < 15 else bytes([240 | code]) + var(len(items))) + b"".join(_one(of, x) for x in items)
    return b"" if kind == "bool" else zig(v) if kind == "int" else var(len(v)) + v if kind == "bytes" else v


def record(*fields):
    """A struct in Thrift's compact form, from (number, kind, value); the kinds are bool, int, bytes, record and list: (kind, [values])."""
    out, last = b"", 0
    for number, kind, v in fields:
        out += bytes([number - last << 4 | {"bool": 1 if v else 2, "int": 6, "bytes": 8, "list": 9, "record": 12}[kind]]) + _one(kind, v)
        last = number
    return out + b"\0"


def pack(codec, data):
    if codec == "zstd":
        import zstandard
        return zstandard.ZstdCompressor().compress(data)
    if codec == "gzip":
        c = zlib.compressobj(6, zlib.DEFLATED, 31)
        return c.compress(data) + c.flush()
    if codec == "snappy":
        return var(len(data)) + b"".join(bytes([len(data[i:i + 60]) - 1 << 2]) + data[i:i + 60] for i in range(0, len(data), 60))
    return data


def _runs(levels):
    out, i = b"", 0
    while i < len(levels):
        j = i
        while j < len(levels) and levels[j] == levels[i]:
            j += 1
        out += var(j - i << 1) + bytes([levels[i]])
        i = j
    return out


def _packed(numbers, width):
    groups = (len(numbers) + 7) // 8
    return var(groups << 1 | 1) + sum(n << width * i for i, n in enumerate(numbers)).to_bytes(groups * width, "little")


def _plain(values):
    if values and isinstance(values[0], bool):
        return sum(v << i for i, v in enumerate(values)).to_bytes((len(values) + 7) // 8, "little")
    return b"".join(struct.pack("<q", v) if isinstance(v, int) else struct.pack("<I", len(v.encode())) + v.encode() for v in values)


def file(columns, group=0, codec="zstd", words=True, v2=False):
    """The bytes of a file with these columns, {name: [values, None where one is missing]}, with `group` rows in a group."""
    rows, out, groups = len(next(iter(columns.values()))), bytearray(b"PAR1"), []
    step = group or rows or 1
    kinds = {name: next((0 if isinstance(v, bool) else 2 if isinstance(v, int) else 6 for v in values if v is not None), 6) for name, values in columns.items()}
    for first in range(0, rows, step):
        chunks, begin = [], len(out)
        for name, every in columns.items():
            values, start = every[first:first + step], len(out)
            have, table = [v for v in values if v is not None], words and kinds[name] == 6
            if table:
                order = {v: i for i, v in enumerate(dict.fromkeys(have))}
                raw = _plain(list(order))
                body = pack(codec, raw)
                out += record((1, "int", 2), (2, "int", len(raw)), (3, "int", len(body)), (7, "record", record((1, "int", len(order)), (2, "int", 0)))) + body
                width = max(1, (len(order) - 1).bit_length())
                data, how = bytes([width]) + _packed([order[v] for v in have], width), 8
            else:
                data, how = _plain(have), 0
            page, levels = len(out), _runs([v is not None for v in values])
            if v2:
                body, size = levels + pack(codec, data), len(levels) + len(data)
                head = (8, "record", record((1, "int", len(values)), (2, "int", len(values) - len(have)), (3, "int", len(values)), (4, "int", how), (5, "int", len(levels)), (6, "int", 0), (7, "bool", True)))
            else:
                raw = struct.pack("<I", len(levels)) + levels + data
                body, size = pack(codec, raw), len(raw)
                head = (5, "record", record((1, "int", len(values)), (2, "int", how), (3, "int", 3), (4, "int", 3)))
            out += record((1, "int", 3 if v2 else 0), (2, "int", size), (3, "int", len(body)), head) + body
            meta = [(1, "int", kinds[name]), (2, "list", ("int", [0, 3, 8])), (3, "list", ("bytes", [name.encode()])), (4, "int", CODEC[codec]), (5, "int", len(values)), (6, "int", size), (7, "int", len(out) - start), (9, "int", page)]
            chunks.append(record((2, "int", start), (3, "record", record(*meta, *([(11, "int", start)] if table else [])))))
        groups.append(record((1, "list", ("record", chunks)), (2, "int", len(out) - begin), (3, "int", len(have) + values.count(None))))
    shape = [record((4, "bytes", b"schema"), (5, "int", len(columns))), *(record((1, "int", kinds[n]), (3, "int", 1), (4, "bytes", n.encode())) for n in columns)]
    end = record((1, "int", 2), (2, "list", ("record", shape)), (3, "int", rows), (4, "list", ("record", groups)))
    return bytes(out + end + struct.pack("<I", len(end)) + b"PAR1")

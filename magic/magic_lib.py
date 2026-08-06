"""Read Magic Music Visuals .magic project files.

Format: a short header followed by a zlib stream containing the project XML.
The zlib header is located by scanning for its 2-byte signature rather than
assuming a fixed offset, since the prefix length varies between files.
"""
import zlib, re

ZLIB_SIGS = (b"\x78\x9c", b"\x78\x01", b"\x78\xda", b"\x78\x5e")


def read_magic(path):
    """Return the project XML as text, or None if it cannot be decoded."""
    raw = open(path, "rb").read()
    # Try the plain cases first, then scan a short window for a zlib header.
    for off in range(0, min(len(raw), 64)):
        if raw[off:off+2] in ZLIB_SIGS:
            try:
                return zlib.decompress(raw[off:]).decode("utf-8", "replace")
            except Exception:
                continue
    try:
        return zlib.decompress(raw).decode("utf-8", "replace")
    except Exception:
        return None

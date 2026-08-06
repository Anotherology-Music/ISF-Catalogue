"""Wire an ISF node's inputs to sequential MIDI CCs inside a .magic project.

Learned from an A/B diff of the same node connected vs unconnected:

    linked      0 -> 1        the control is driven
    open        0 -> 1        the control's sub-panel is expanded (cosmetic)
    layerID                   which input source (Source 0 == Layer id 18 here)
    feature     0 -> 3        feature type: MIDI CC
    subFeature  0 -> <cc>     the CC number itself
    <ValueOperators/>  ->  a copied <ValueOperator> block (the Offset modifier)

The ValueOperator is copied verbatim from a control the user connected by hand,
so its formatting and every attribute we don't understand are preserved exactly
rather than reconstructed from guesswork.

Same safety rules as rewrite_refs.py: never overwrite the input, back up with
an MMV-openable name, preserve the 3-byte prefix, verify by re-reading.
"""
import os, sys, re, zlib, shutil

D = os.environ.get("MAGIC_TEST_DIR", os.path.dirname(os.path.abspath(__file__)))


def split_magic(path):
    raw = open(path, "rb").read()
    for i in range(0, 64):
        if raw[i:i+2] in (b"\x78\x9c", b"\x78\x01", b"\x78\xda", b"\x78\x5e"):
            try:
                return raw[:i], zlib.decompress(raw[i:]).decode("utf-8")
            except Exception:
                continue
    raise ValueError("no zlib stream in %s" % path)


def backup(path):
    d = os.path.join(os.path.dirname(path), "_backups")
    os.makedirs(d, exist_ok=True)
    dst = os.path.join(d, os.path.splitext(os.path.basename(path))[0] + "__original.magic")
    if not os.path.exists(dst):
        shutil.copy2(path, dst)
    return dst


def find_input(xml, name):
    """Return (start, end) span of the <InputValue name="..."> ... </InputValue> element."""
    m = re.search(r'<InputValue\s+name="%s"' % re.escape(name), xml)
    if not m:
        return None
    end = xml.find("</InputValue>", m.start())
    if end < 0:
        return None
    return m.start(), end + len("</InputValue>")


def set_attr(frag, attr, value):
    """Replace attr="..." within the opening tag of frag."""
    pat = re.compile(r'(\b%s=")([^"]*)(")' % re.escape(attr))
    if not pat.search(frag):
        raise ValueError("attribute %s not found" % attr)
    return pat.sub(lambda m: m.group(1) + str(value) + m.group(3), frag, count=1)


def connect(path, node_plugin, mapping, template_param, out_suffix="connected"):
    prefix, xml = split_magic(path)
    print("backup   : %s" % os.path.basename(backup(path)))

    # Borrow the operator block from the hand-made connection so formatting matches.
    span = find_input(xml, template_param)
    if not span:
        print("ABORT: template parameter %r not found" % template_param)
        return None
    tpl = xml[span[0]:span[1]]
    ops = re.search(r"<ValueOperators>.*?</ValueOperators>", tpl, re.S)
    if not ops:
        print("ABORT: %r has no <ValueOperators> block to copy" % template_param)
        return None
    ops_block = ops.group(0)
    tpl_feature = re.search(r'\bfeature="(\d+)"', tpl).group(1)
    tpl_layer = re.search(r'\blayerID="(-?\d+)"', tpl).group(1)
    print("template : %s  ->  feature=%s layerID=%s" % (template_param, tpl_feature, tpl_layer))
    print("operator : %s" % ops_block.replace("\n", " ")[:96] + " ...")
    print()

    out = xml
    done, missing = [], []
    for param, cc in mapping:
        span = find_input(out, param)
        if not span:
            missing.append(param)
            continue
        frag = out[span[0]:span[1]]
        frag = set_attr(frag, "linked", 1)
        frag = set_attr(frag, "open", 1)
        frag = set_attr(frag, "layerID", tpl_layer)
        frag = set_attr(frag, "feature", tpl_feature)
        frag = set_attr(frag, "subFeature", cc)
        if "<ValueOperators/>" in frag:
            frag = frag.replace("<ValueOperators/>", ops_block, 1)
        elif re.search(r"<ValueOperators\s*/>", frag):
            frag = re.sub(r"<ValueOperators\s*/>", lambda m: ops_block, frag, count=1)
        out = out[:span[0]] + frag + out[span[1]:]
        done.append((param, cc))

    print("connected %d parameter(s):" % len(done))
    for p, cc in done:
        print("   %-16s -> CC #%d" % (p, cc))
    if missing:
        print("NOT FOUND: %s" % ", ".join(missing))

    # verification pass on the finished XML
    print("\nverification:")
    ok = True
    for param, cc in done:
        s = find_input(out, param)
        frag = out[s[0]:s[1]]
        got_cc = re.search(r'\bsubFeature="(\d+)"', frag).group(1)
        got_link = re.search(r'\blinked="(\d+)"', frag).group(1)
        got_feat = re.search(r'\bfeature="(\d+)"', frag).group(1)
        has_op = "<ValueOperator " in frag
        good = (got_cc == str(cc) and got_link == "1" and got_feat == tpl_feature and has_op)
        ok &= good
        if not good:
            print("   FAIL %-16s linked=%s feature=%s subFeature=%s operator=%s"
                  % (param, got_link, got_feat, got_cc, has_op))
    print("   all %d parameters verified" % len(done) if ok else "   VERIFICATION FAILED")
    if not ok:
        return None

    # nothing outside the InputValues should have moved
    if out.count("<Node ") != xml.count("<Node ") or out.count("<Scene") != xml.count("<Scene"):
        print("ABORT: node/scene counts changed")
        return None

    data = zlib.compress(out.encode("utf-8"), 6)
    dst = os.path.join(os.path.dirname(path),
                       os.path.splitext(os.path.basename(path))[0] + "_" + out_suffix + ".magic")
    open(dst, "wb").write(prefix + data)
    _, back = split_magic(dst)
    assert back == out
    print("\nwrote    : %s (%d bytes, prefix %s preserved)"
          % (os.path.basename(dst), os.path.getsize(dst), prefix.hex()))
    return dst


if __name__ == "__main__":
    src = os.path.join(D, "test_minimal_ISF_Connections.magic")
    # BrickSize is already on CC #14 by hand; continue the sequence from there.
    params = ["FillSize", "BrickOffset X", "BrickOffset Y",
              "FillColor R", "FillColor G", "FillColor B", "FillColor A",
              "BrickColor R", "BrickColor G", "BrickColor B", "BrickColor A"]
    mapping = [(p, 15 + i) for i, p in enumerate(params)]
    connect(src, "Brick Pattern", mapping, template_param="BrickSize")

"""Wire an ISF node's inputs to MIDI inside a .magic project.

Learned from an A/B diff of the same node connected vs unconnected:

    linked      0 -> 1        the control is driven
    open        0 -> 1        the control's sub-panel is expanded (cosmetic)
    layerID                   which input source (see "Sources are per channel")
    feature     0 -> 1/3/5    which kind of MIDI message (see FEATURES)
    subFeature  0 -> <cc>     the CC number -- MIDI CC only
    <ValueOperators/>  ->  a copied <ValueOperator> block (the Offset modifier)

The ValueOperator is copied verbatim from a control the user connected by hand,
so its formatting and every attribute we don't understand are preserved exactly
rather than reconstructed from guesswork.

Feature numbers
---------------
Read off a project MMV itself wrote, with one control connected to each kind of
message by hand:

    feature="1"   Pitch Bend          subFeature="0"
    feature="3"   MIDI CC             subFeature="<cc>"
    feature="5"   Channel Pressure    subFeature="0"

Only MIDI CC carries a number. Pitch Bend and Channel Pressure do not, because
there is exactly one stream of each per MIDI channel -- the channel IS the
address.

Sources are per channel
-----------------------
A control does not name its own channel. It names a Layer (what MMV's UI calls
a Source) through `layerID`, and that Layer names a Track, which carries the
device and channel:

    <InputValue name="Tilt" layerID="3" feature="1" subFeature="0" .../>
    <Layer name="Laser Tilt PB" id="3" trackID="282" .../>
    <Track id="282" channel="8" name="Out to Visuals" isMidi="1"/>

So three independent Pitch Bend controls -- a laser's yaw, tilt and roll -- need
three channels, and therefore three Sources, inside one project. Anything
generating connections has to think per channel, not per project. Layer names
are cosmetic: MMV's Project Import matches on device + channel and renames on
collision.

Same safety rules as rewrite_refs.py: never overwrite the input, back up with
an MMV-openable name, preserve the 3-byte prefix, verify by re-reading.
"""
import os, sys, re, zlib, shutil

# feature numbers, by the name MMV shows in its own MIDI menu
FEATURES = {
    "Pitch Bend": 1,
    "CC": 3,
    "Channel Pressure": 5,
}
# The only one addressed by a number rather than by its channel alone.
NUMBERED_FEATURES = (FEATURES["CC"],)


def feature_for(type_name, default=None):
    """Feature number for a type name. `default` is used when type_name is None."""
    if type_name is None:
        return default
    key = str(type_name).strip().lower()
    for name, num in FEATURES.items():
        if name.lower() == key:
            return num
    raise ValueError("unknown MIDI feature type %r (expected one of: %s)"
                     % (type_name, ", ".join(sorted(FEATURES))))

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
    """Wire controls in `path`, writing a new <name>_<out_suffix>.magic.

    mapping entries are either

        (param, number)                 -- the template's own feature type
        (param, type_name, number)      -- "CC" / "Pitch Bend" / "Channel Pressure"

    `number` is ignored for Pitch Bend and Channel Pressure, which have no
    number; pass None for readability. The template parameter supplies the
    ValueOperator block, the layerID and -- for two-item entries -- the feature,
    so a template connected to Pitch Bend by hand produces Pitch Bend rows.

    Note the layerID comes from the template, so every control wired by one call
    ends up on the TEMPLATE'S channel. Wiring several channels in one project
    means one call per channel, each with a template already connected to that
    channel. See "Sources are per channel" above.
    """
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
    for entry in mapping:
        if len(entry) == 3:
            param, type_name, cc = entry
        else:
            param, cc = entry
            type_name = None
        feature = feature_for(type_name, default=int(tpl_feature))
        # Only MIDI CC is addressed by a number. Writing a CC number into a
        # Pitch Bend row would be meaningless, and writing None would put the
        # text "None" into the file.
        sub = cc if feature in NUMBERED_FEATURES else 0
        span = find_input(out, param)
        if not span:
            missing.append(param)
            continue
        frag = out[span[0]:span[1]]
        frag = set_attr(frag, "linked", 1)
        frag = set_attr(frag, "open", 1)
        frag = set_attr(frag, "layerID", tpl_layer)
        frag = set_attr(frag, "feature", feature)
        frag = set_attr(frag, "subFeature", sub)
        if "<ValueOperators/>" in frag:
            frag = frag.replace("<ValueOperators/>", ops_block, 1)
        elif re.search(r"<ValueOperators\s*/>", frag):
            frag = re.sub(r"<ValueOperators\s*/>", lambda m: ops_block, frag, count=1)
        out = out[:span[0]] + frag + out[span[1]:]
        done.append((param, feature, sub))

    name_of = {v: k for k, v in FEATURES.items()}
    print("connected %d parameter(s):" % len(done))
    for p, feature, sub in done:
        label = name_of.get(feature, "feature %s" % feature)
        print("   %-16s -> %s%s" % (p, label,
                                    " #%s" % sub if feature in NUMBERED_FEATURES else ""))
    if missing:
        print("NOT FOUND: %s" % ", ".join(missing))

    # verification pass on the finished XML
    print("\nverification:")
    ok = True
    for param, feature, sub in done:
        s = find_input(out, param)
        frag = out[s[0]:s[1]]
        got_cc = re.search(r'\bsubFeature="(\d+)"', frag).group(1)
        got_link = re.search(r'\blinked="(\d+)"', frag).group(1)
        got_feat = re.search(r'\bfeature="(\d+)"', frag).group(1)
        has_op = "<ValueOperator " in frag
        good = (got_cc == str(sub) and got_link == "1"
                and got_feat == str(feature) and has_op)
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
    # Two-item entries inherit the template's feature type (MIDI CC here).
    mapping = [(p, 15 + i) for i, p in enumerate(params)]
    # A three-item entry names the type instead, e.g.
    #   ("Yaw", "Pitch Bend", None), ("Intensity", "Channel Pressure", None)
    connect(src, "Brick Pattern", mapping, template_param="BrickSize")

# Brief for the MME agent — reusing the ISF Catalogue

You are being asked to decide whether MME should **reuse** parts of an existing
tool (the ISF Shader Catalogue) or **build its own** equivalent. This document
tells you what exists, what it does well, what it genuinely cannot do, and the
constraints you must respect.

Nothing here obliges you to reuse any of it. A clean rebuild may well be the
right answer. But make that call knowing what's already been solved, because
some of it took several days and a lot of dead ends.

---

## 1. Access you need

**Read-only is enough to evaluate and to copy code out of.**

| Path | Access | Why |
|---|---|---|
| `C:\Users\<you>\repos\ISF\_catalogue\` | **read** | all source; see §2 |
| `C:\Users\<you>\OneDrive\Documents\OpenGL\ISF\WORKFLOW.md` | **read** | conventions and constraints |
| `https://github.com/<owner>/MME` | read | your own project |

**Do not request write access to `C:\Users\<you>\OneDrive\Documents\OpenGL\ISF`.**
That is the live shader library that Magic Music Visuals loads from. Projects
reference shaders by exact path and filename; renaming or moving a file silently
breaks projects, and the owner may not discover it until a gig. Treat it as
strictly read-only. Copy out of it freely.

Two environment facts that will otherwise waste your time:

- **`OneDrive\Documents\**` is write-protected** by Windows Controlled Folder
  Access. Shell writes there fail with a *misleading* `FileNotFoundException` /
  "No such file or directory" naming the **destination**, which reads like a
  missing-source bug. `python.exe` and `git.exe` have been granted exceptions;
  other executables have not. Other OneDrive folders (`Desktop`, `Music`,
  `OpenGL Files`) are writable.
- **`C:\Users\<you>\repos\`** is fully writable and is where build output belongs.

---

## 2. What exists

`C:\Users\<you>\repos\ISF\_catalogue\`

```
ISF-Catalogue.html          the built app (~1.3 MB) — do not edit, it is generated
build\catalogue_template.html   THE SOURCE (1,839 lines, ~89 KB) — edit this
build\assemble.py           injects the data blob + guide into the template
build\build_catalogue.py    scans disk, parses ISF headers, emits the data blob
build\catalogue_server.py   optional localhost helper: move/delete with safety
build\magic_lib.py          decoder for MMV .magic project files
build\connect_inputs.py     wires ISF inputs to MIDI (CC / Pitch Bend / Channel Pressure)
build\xref.py               shader ↔ project cross-reference
build\rewrite_refs.py       safely repoint a project's shader reference
roots.json                  which disk locations get scanned
```

The app is **vanilla JS, no frameworks, no build step** beyond string
substitution. One self-contained HTML file; the data is a gzip+base64 blob
inflated at load via `DecompressionStream`.

### The part most likely worth reusing

**Lines 345–670 of `build\catalogue_template.html`** — about 325 lines / 13.7 KB.
This is the ISF → WebGL translation layer, and it is where the hard-won
knowledge lives:

| Function | Does |
|---|---|
| `preprocessISF(src, inputs)` | turns an ISF fragment shader into compilable GLSL ES 1.00 |
| `buildVert(fragSrc)` | generates a vertex shader matching whatever varyings the fragment declares |
| `GLSL_TYPE`, `SHADERTOY` | ISF type → GLSL type map; Shadertoy globals to shim |
| `makeGL`, `compile`, `buildProgram` | context and program setup |
| `defaultFor(input)` | ISF `DEFAULT` → a usable initial value, per type |
| `setUniforms`, `drawOnce` | bind all uniforms and render one frame |
| `testTexture` | synthetic input image for filters |
| `diagnose(entry, msg)` | classifies a compile failure honestly (see §4) |

Also likely relevant to MME specifically:

- **`controlFor(input)`** (line 1177) — generates a UI control from an ISF
  `INPUT`: slider for `float`, **dropdown for `long` using `VALUES`/`LABELS`**,
  colour picker, checkbox, two sliders for `point2D`. If MME needs to render ISF
  parameter UI, this is done.
- **`connect_inputs.py`** — writes MIDI connections *into* a `.magic` project:
  sets `linked=1`, `feature`, `subFeature` on each `InputValue` and copies the
  `ValueOperator` block. `feature` is `1` for Pitch Bend, `3` for MIDI CC and `5`
  for Channel Pressure; only MIDI CC carries a number in `subFeature`, since
  there is one Pitch Bend and one Channel Pressure stream *per MIDI channel*.
  The channel itself is not on the control — it comes from the Layer that
  `layerID` points at, so several channels in one project means several Layers.
  This is squarely MIDI-editor territory and may be the single most directly
  relevant piece to you.
- **`magic_lib.py`** — `.magic` files are a short prefix followed by a **zlib
  stream containing XML**. Locate the stream by scanning the first ~64 bytes for
  a zlib signature (`78 9c`/`78 01`/`78 da`/`78 5e`); the prefix length varies.

### Hard-won `.magic` format knowledge

Worth having even if you reuse no code:

- The 3-byte prefix is **random per save, not a checksum**. Proven by saving the
  same project twice: identical payloads, different prefixes. Safe to preserve
  verbatim when rewriting.
- Recompression need not match MMV's encoder byte-for-byte. MMV opens a
  re-zlibbed file happily.
- Shader references appear as `<Node isfFilename="..." pluginName="...">`.
  **`isfFilename` (absolute path) is what MMV actually loads. `pluginName` is
  only the label on the node.** Proven by breaking each in turn: breaking the
  path produces *"module could not be loaded"*; breaking the name changes only
  the node's title.
- Every one of 249 observed `isfFilename` nodes **also** carried a `pluginName`.
  A tool that rewrites references must update both.
- Non-ASCII in attributes is stored as **XML numeric entities** (`&#178;`), not
  UTF-8. Preserve that encoding.
- Shaders inside MMV's *Additional Module Folders* are resolvable **by
  filename**; anything outside can only be referenced by absolute path. This is
  what makes renaming dangerous and moving safe (and vice-versa for path refs).

---

## 3. What it does well (verified, not claimed)

- Parses ISF JSON headers across **811 distinct shaders** from 14 disk locations.
- Preprocessing is clean across the whole corpus: **0 duplicate uniform
  declarations, 0 inputs failing to become uniforms, 0 missing `RENDERSIZE`**
  (verified out-of-browser by `build\verify_preprocess.js`, which extracts the
  real functions from the template rather than reimplementing them — a pattern
  worth copying).
- **~77% of shaders render a live preview.** The remainder fail for known,
  categorised reasons — not mysteriously.
- Generates working UI controls from ISF `INPUTS`, including `long` dropdowns
  that most quick implementations get wrong.
- Cross-references shaders against 108 MMV projects, attributing **which
  specific copy** each project uses.

---

## 4. What it genuinely cannot do

Read this section properly. It is the main input to your reuse-or-rebuild call.

**WebGL1 / GLSL ES 1.00 only.** Roughly 23% of the corpus will not preview:

| Cause | Notes |
|---|---|
| **WebGL1 restrictions** | non-constant loop bounds, non-constant array indexing. Desktop OpenGL in MMV has no such limits — these shaders work fine there. |
| **Multi-pass** | ISF `PASSES` and `PERSISTENT` buffers are **not implemented at all**. Single pass only. Any feedback/accumulation shader is out. |
| **Genuinely malformed** | mostly incomplete AI conversions. MMV rejects these too. |

`diagnose()` distinguishes these, and the UI labels browser-only limits amber
("preview limitation, likely fine in MMV") rather than red. **If you build your
own renderer, keep that distinction.** Telling the owner a working shader is
broken destroys trust in the tool fast.

**No MIDI.** The catalogue has no MIDI input whatsoever. Controls are mouse-only.
This is probably the biggest gap from MME's perspective — and the most obvious
thing MME brings that the catalogue lacks.

**No audio reactivity.** ISF `audio`/`audioFFT` inputs are bound to the static
test texture.

**No real video or camera input.** `image` inputs get a synthetic gradient +
checkerboard. Fine for seeing a filter's shape; useless for judging real output.

**Precision differs from MMV.** The preprocessor defaults to
`precision highp float`. MMV/desktop GL may effectively give you something else.
Shaders relying on precision behaviour can look different.

**A shared WebGL context degrades.** After roughly a few hundred
compile/delete cycles, a single context starts **rejecting shaders that compile
perfectly in a fresh one**. This produced false "compile error" badges for days
before it was diagnosed. Mitigations now in place, and worth copying:
- recycle the context every ~150 compiles — **on a new `<canvas>`**, because
  `getContext()` on the same canvas returns the *same* context, making naive
  "recycling" a silent no-op;
- retry a failure once on a guaranteed-fresh context before believing it.

**Rendering hundreds of thumbnails will freeze the page.** Compiling GLSL is
main-thread work. The fix: a per-frame time budget (~10 ms), discarding queued
jobs whose card has scrolled out of view, and caching rendered thumbnails.

**The data is a snapshot, not live.** A Python scan produces a ~1.2 MB blob at
build time. Nothing watches the filesystem. Adding or changing a shader requires
a rebuild (a couple of minutes, mostly hashing).

**Windows-only in places.** `catalogue_server.py` recycles files via
`SHFileOperationW` through `ctypes`; paths are hardcoded Windows absolutes.
`roots.json` externalises the scan locations, but nothing else is portable.

---

## 5. Constraints you must respect

1. **The ISF library is read-only.** No writes, renames, moves or deletes under
   `C:\Users\<you>\OneDrive\Documents\OpenGL\ISF`.
2. **Never rename a shader that a project references by filename.** Check with
   `build\xref.py` first. One shader (`New Lasers`) is referenced 1,238 times.
3. **Do not modify `.magic` project files** without: a backup that keeps the
   `.magic` extension (MMV's open dialog filters on it, so `foo.magic.orig` is
   invisible and useless as a restore path), and a verified round-trip.
4. **Do not edit `ISF-Catalogue.html` directly** — it is generated. Edit
   `build\catalogue_template.html` and run `build\assemble.py`.
5. **`build_catalogue.py` takes minutes.** Don't run it to test a UI change;
   `assemble.py` alone is enough.
6. The owner is a **musician and visual artist, not a programmer**. Explain
   decisions in plain terms and flag anything that risks his projects.

---

## 6. How to decide

**Reuse makes most sense for:** the ISF header parser, the GLSL preprocessor and
vertex-shader generator, the ISF-input → UI-control mapping, `defaultFor`, and the
`.magic` format knowledge. These encode specific, tested solutions to problems
that look trivial and are not — the `RENDERSIZE`-via-macro injection bug alone
silently broke 349 filters.

**Building your own makes most sense if:** MME needs multi-pass, persistent
buffers, real MIDI-driven parameters, audio reactivity, or live video input.
None of those exist here, and bolting them onto a WebGL1 single-pass renderer may
be more work than starting clean with WebGL2.

**Doing nothing is a legitimate answer.** MMV already runs these shaders properly.
An in-browser previewer will always be a rougher approximation, and two tools
sharing code also share bugs and coupling.

### Verify rather than trust

Please confirm these yourself rather than taking my word for it:

- Read `build\catalogue_template.html` lines 345–670 and judge the code quality.
- Run `node build\verify_preprocess.js` to see the preprocessor tested over the
  real corpus.
- Read `build\connect_inputs.py` — decide whether MME should own that capability.
- Check whether MME already has an ISF parser, and if so how the two differ.

### A warning about verification

Testing this thing is genuinely awkward. Heavy GPU loops **wedge an in-app
browser pane**, which then times out on even trivial calls. Compile in small
batches (~40–60 per call) with resumable state on `window`, and prefer
out-of-browser verification (extract the functions and run them under Node) where
you can. Several hours were lost to "verified" claims that had only tested the
wrong thing.

---

## 7. Report back with

- What MME already has that overlaps.
- Which specific pieces (if any) you would reuse, and how — copy, shared module,
  or import.
- What you would build fresh, and why.
- Whether tighter integration would actually help the owner experiment with
  shaders outside MMV, or whether it is effort better spent elsewhere.
- An honest recommendation, including the case for doing nothing.

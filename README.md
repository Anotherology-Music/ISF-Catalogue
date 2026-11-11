# ISF Catalogue — reusable parts

Extracted pieces of a tool that catalogues and previews
[Interactive Shader Format](https://isf.video) shaders, and cross-references them
against Magic Music Visuals projects.

Published so other tools — and AI agents working on them — can read and reuse
the parts that took real effort to get right.

## What's here

| File | What it is |
|---|---|
| `src/isf-webgl-core.js` | ISF → WebGL1: header parsing, GLSL preprocessing, vertex-shader generation, uniform binding, failure classification |
| `src/isf-controls.js` | ISF `INPUTS` → working UI controls |
| `magic/magic_lib.py` | decoder for MMV `.magic` project files |
| `magic/connect_inputs.py` | writes MIDI connections (CC, Pitch Bend, Channel Pressure) into an MMV project |
| `docs/INTEGRATION-BRIEF.md` | full assessment: capabilities, limitations, traps |

## Things worth knowing

**ISF preprocessing is not as simple as it looks.**

- `RENDERSIZE` is reached *through* the `IMG_*` macros, not only by name. Testing
  whether a shader "mentions RENDERSIZE" misses every filter that uses
  `IMG_THIS_PIXEL`, and they all then fail to compile.
- Several injection paths can want the same uniform. An ISF input named `iMouse`
  collides with a Shadertoy shim and produces a GLSL "redefinition" error.
- ISF filters expect varyings from a companion `.vs`. Generate a vertex shader
  matching whatever the fragment declares, or linking fails.

**A shared WebGL context degrades.** After a few hundred compile/delete cycles it
starts *rejecting shaders that compile perfectly in a fresh context*. Recycle
periodically — and note that `getContext()` on the same canvas returns the **same**
context, so recycling requires a new `<canvas>` or it silently does nothing.

**`.magic` files** are a short prefix followed by a zlib stream containing XML.
The prefix is random per save, not a checksum, so it can be preserved verbatim.
Shader references live in `<Node isfFilename="..." pluginName="...">`;
`isfFilename` is what MMV loads, `pluginName` is only the node's label.

**Element ids are namespaced per element type.** A `Layer id="2"`, a
`Track id="2"` and an `InputValue id="2"` are three different things in the same
file. Checking ids for global uniqueness reports dozens of false clashes on a
project MMV wrote itself.

**MIDI feature numbers**, read off a project with one control connected to each
kind of message by hand:

| `feature` | message | `subFeature` |
|---|---|---|
| `1` | Pitch Bend | `0` |
| `3` | MIDI CC | the CC number |
| `5` | Channel Pressure | `0` |

Only MIDI CC carries a number. Pitch Bend and Channel Pressure do not, because
there is one stream of each **per MIDI channel** — the channel is the address.

**A control does not name its channel.** It names a Layer (what the UI calls a
Source) via `layerID`; the Layer names a Track; the Track carries the device and
channel:

```xml
<InputValue name="Tilt" layerID="3" feature="1" subFeature="0" .../>
<Layer name="Laser Tilt PB" id="3" trackID="282" .../>
<Track id="282" channel="8" name="Out to Visuals" isMidi="1"/>
```

The consequence is easy to miss: three independent Pitch Bend controls — a
laser's yaw, tilt and roll — need three channels and therefore three Sources
inside one project. Anything generating connections has to work per channel, not
per project. Layer names are cosmetic; MMV's Project Import matches on device +
channel and renames on collision.

**A `.magic` cannot safely be edited while MMV has it open.** MMV takes no file
lock, but it holds the project in memory and reserialises all of it on its next
save, so an outside edit is written, verifies clean, and is then silently
discarded. Generate a new project and use MMV's Project Import instead.

## Limitations

WebGL1 only — no multi-pass, no persistent buffers, no MIDI, no audio
reactivity, no real video input. Roughly a quarter of a real-world shader
collection will not preview, mostly for browser-only reasons that desktop
OpenGL does not share. `docs/INTEGRATION-BRIEF.md` covers this properly.

## Licence

MIT — do what you like with it.

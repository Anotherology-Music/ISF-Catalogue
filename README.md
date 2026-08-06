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
| `magic/connect_inputs.py` | writes MIDI CC mappings into an MMV project |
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

## Limitations

WebGL1 only — no multi-pass, no persistent buffers, no MIDI, no audio
reactivity, no real video input. Roughly a quarter of a real-world shader
collection will not preview, mostly for browser-only reasons that desktop
OpenGL does not share. `docs/INTEGRATION-BRIEF.md` covers this properly.

## Licence

MIT — do what you like with it.

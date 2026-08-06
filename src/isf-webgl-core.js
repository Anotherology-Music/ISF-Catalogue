// ISF -> WebGL1 core, extracted from the ISF Catalogue.
//
// Turns an Interactive Shader Format fragment shader into something a
// browser will compile and run: parses the JSON header, injects the
// uniforms an ISF host is expected to provide, shims Shadertoy globals,
// generates a matching vertex shader, binds uniforms, and classifies
// failures honestly (browser limitation vs genuinely broken shader).
//
// No dependencies. No build step. Vanilla JS.

const GLSL_TYPE = { float:"float", bool:"bool", long:"int", color:"vec4", point2D:"vec2", image:"sampler2D", audio:"sampler2D", audioFFT:"sampler2D", event:"bool" };
const SHADERTOY = [["vec3","iResolution"],["float","iTime"],["float","iGlobalTime"],["float","iTimeDelta"],["int","iFrame"],["vec4","iMouse"],["vec4","iDate"]];

// ISF filters declare varyings that live in a companion .vs we don't have.
// Generate a vertex shader that matches whatever the fragment side declares,
// feeding each one the base UV so the program at least links and renders.
function buildVert(fragSrc){
  const vars = [];
  const re = /^[ \t]*varying\s+(?:(?:lowp|mediump|highp)\s+)?(\w+)\s+(\w+)\s*;/gm;
  let m;
  while ((m = re.exec(fragSrc))) vars.push([m[1], m[2]]);
  let s = "attribute vec2 aPos;\n";
  for (const [t,n] of vars) s += "varying " + t + " " + n + ";\n";
  s += "void main(){\n  vec2 uv = aPos*0.5+0.5;\n";
  for (const [t,n] of vars){
    const fill = t === "vec2" ? "uv"
               : t === "vec3" ? "vec3(uv,0.0)"
               : t === "vec4" ? "vec4(uv,0.0,1.0)"
               : t === "float" ? "uv.x" : t + "(0)";
    s += "  " + n + " = " + fill + ";\n";
  }
  s += "  gl_Position = vec4(aPos,0.0,1.0);\n}";
  return s;
}

function preprocessISF(src, inputs){
  src = src.replace(/^\s*#version[^\n]*\r?\n/m, "");
  const prec = [];
  src = src.replace(/^[ \t]*precision\s+(lowp|mediump|highp)\s+\w+\s*;[ \t]*\r?\n?/gm, m => { prec.push(m.trim()); return ""; });

  let macros = "";
  if (/IMG_PIXEL|IMG_NORM_PIXEL|IMG_THIS_PIXEL|IMG_THIS_NORM_PIXEL|IMG_SIZE/.test(src)){
    macros += "\n#define IMG_PIXEL(i,c) texture2D(i,(c)/RENDERSIZE)\n" +
              "#define IMG_NORM_PIXEL(i,c) texture2D(i,(c))\n" +
              "#define IMG_THIS_PIXEL(i) texture2D(i,gl_FragCoord.xy/RENDERSIZE)\n" +
              "#define IMG_THIS_NORM_PIXEL(i) texture2D(i,gl_FragCoord.xy/RENDERSIZE)\n" +
              "#define IMG_SIZE(i) (RENDERSIZE)\n";
  }
  if (/isf_FragNormCoord|vv_FragNormCoord/.test(src)){
    macros += "\n#define isf_FragNormCoord (gl_FragCoord.xy/RENDERSIZE)\n#define vv_FragNormCoord (gl_FragCoord.xy/RENDERSIZE)\n";
  }
  // GLSL ES 3.0 spelling used in a WebGL1 (ES 1.00) context.
  if (/\btexture\s*\(/.test(src) && !/#define\s+texture\b/.test(src)){
    macros += "\n#define texture(s,c) texture2D(s,c)\n";
  }

  // Automatic ISF uniforms. RENDERSIZE and TIME are declared unconditionally:
  // the IMG_* macros above expand to RENDERSIZE, so a literal-mention test
  // misses every filter that only reaches it through a macro.
  let uni = "";
  const declared = n => new RegExp("uniform\\s+(?:(?:lowp|mediump|highp)\\s+)?\\w+\\s+" + n + "\\b").test(src);
  // Track what we have already emitted. Several injection paths can want the
  // same name — an ISF INPUT called `iMouse` collides with the Shadertoy shim,
  // and emitting it twice is a GLSL "redefinition" error.
  const emitted = new Set();
  const emit = (t, n) => {
    if (!n || emitted.has(n) || declared(n)) return;
    emitted.add(n);
    uni += "uniform " + t + " " + n + ";\n";
  };

  for (const [t,n] of [["vec2","RENDERSIZE"],["float","TIME"]]) emit(t, n);
  const probe = src + macros;
  const ifUsed = (t, n) => { if (new RegExp("\\b" + n + "\\b").test(probe)) emit(t, n); };
  for (const [t,n] of [["float","TIMEDELTA"],["int","PASSINDEX"],["int","FRAMEINDEX"],["vec4","DATE"]]) ifUsed(t, n);
  // INPUTS first: an ISF input's declared type wins over the Shadertoy shim's guess.
  for (const inp of (inputs || [])) emit(GLSL_TYPE[inp.TYPE] || "float", inp.NAME);
  // Shadertoy ports are common in this collection — shim their globals.
  for (const [t,n] of SHADERTOY) ifUsed(t, n);
  for (let i = 0; i < 4; i++) ifUsed("sampler2D", "iChannel" + i);

  const precision = prec.length ? prec.join("\n") + "\n" : "precision highp float;\n";
  return precision + uni + macros + "\n" + src;
}

function makeGL(canvas){
  const gl = canvas.getContext("webgl", {preserveDrawingBuffer:true, antialias:false, premultipliedAlpha:false})
          || canvas.getContext("experimental-webgl", {preserveDrawingBuffer:true});
  if (!gl) return null;
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  return gl;
}

function compile(gl, src, type){
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)){
    const log = gl.getShaderInfoLog(s) || "unknown compile error";
    gl.deleteShader(s);
    throw new Error(log.trim());
  }
  return s;
}

function buildProgram(gl, entry){
  const frag = compile(gl, preprocessISF(entry.src, entry.inputs), gl.FRAGMENT_SHADER);
  const vert = compile(gl, buildVert(entry.src), gl.VERTEX_SHADER);
  const p = gl.createProgram();
  gl.attachShader(p, vert); gl.attachShader(p, frag);
  gl.linkProgram(p);
  gl.deleteShader(frag); gl.deleteShader(vert);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)){
    const log = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error("link failed: " + log);
  }
  return p;
}

// A test pattern so image-input filters render something recognisable.
let TESTTEX = null;
function testTexture(gl){
  if (TESTTEX && TESTTEX.gl === gl) return TESTTEX.tex;
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const x = c.getContext("2d");
  const g = x.createLinearGradient(0,0,256,256);
  g.addColorStop(0,"#2b6cff"); g.addColorStop(.5,"#ff4ec4"); g.addColorStop(1,"#ffd24e");
  x.fillStyle = g; x.fillRect(0,0,256,256);
  x.fillStyle = "rgba(0,0,0,.28)";
  for (let i=0;i<8;i++) for (let j=0;j<8;j++) if ((i+j)%2) x.fillRect(i*32,j*32,32,32);
  x.strokeStyle = "#fff"; x.lineWidth = 3;
  x.beginPath(); x.arc(128,128,70,0,Math.PI*2); x.stroke();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,c);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  TESTTEX = {gl, tex};
  return tex;
}

function defaultFor(inp){
  const d = inp.DEFAULT;
  switch (inp.TYPE){
    case "bool": case "event": return d ? 1 : 0;
    case "long": return d != null ? d : (inp.VALUES && inp.VALUES.length ? inp.VALUES[0] : 0);
    case "color": return Array.isArray(d) && d.length >= 3 ? d.slice(0,4).concat(d.length<4?[1]:[]) : [1,1,1,1];
    case "point2D": return Array.isArray(d) ? d.slice(0,2) : [0.5,0.5];
    case "image": case "audio": case "audioFFT": return null;
    default: {
      if (typeof d === "number") return d;
      const lo = typeof inp.MIN === "number" ? inp.MIN : 0, hi = typeof inp.MAX === "number" ? inp.MAX : 1;
      return (lo + hi) / 2;
    }
  }
}

function setUniforms(gl, prog, entry, vals, time, w, h){
  const U = n => gl.getUniformLocation(prog, n);
  let l;
  if ((l = U("RENDERSIZE"))) gl.uniform2f(l, w, h);
  if ((l = U("TIME"))) gl.uniform1f(l, time);
  if ((l = U("TIMEDELTA"))) gl.uniform1f(l, 1/60);
  if ((l = U("PASSINDEX"))) gl.uniform1i(l, 0);
  if ((l = U("FRAMEINDEX"))) gl.uniform1i(l, Math.round(time*60));
  if ((l = U("DATE"))) { const d = new Date(); gl.uniform4f(l, d.getFullYear(), d.getMonth()+1, d.getDate(), d.getHours()*3600+d.getMinutes()*60+d.getSeconds()); }
  // Shadertoy compatibility globals
  if ((l = U("iResolution"))) gl.uniform3f(l, w, h, 1);
  if ((l = U("iTime"))) gl.uniform1f(l, time);
  if ((l = U("iGlobalTime"))) gl.uniform1f(l, time);
  if ((l = U("iTimeDelta"))) gl.uniform1f(l, 1/60);
  if ((l = U("iFrame"))) gl.uniform1i(l, Math.round(time*60));
  if ((l = U("iMouse"))) gl.uniform4f(l, w*0.5, h*0.5, 0, 0);
  if ((l = U("iDate"))) { const d = new Date(); gl.uniform4f(l, d.getFullYear(), d.getMonth()+1, d.getDate(), d.getHours()*3600+d.getMinutes()*60+d.getSeconds()); }

  let unit = 0;
  for (let i = 0; i < 4; i++){
    const cl = U("iChannel" + i);
    if (!cl) continue;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, testTexture(gl));
    gl.uniform1i(cl, unit); unit++;
  }
  for (const inp of (entry.inputs || [])){
    const loc = U(inp.NAME); if (!loc) continue;
    const v = vals[inp.NAME];
    switch (inp.TYPE){
      case "bool": case "event": gl.uniform1i(loc, v ? 1 : 0); break;
      case "long": gl.uniform1i(loc, v | 0); break;
      case "color": gl.uniform4f(loc, v[0], v[1], v[2], v.length>3?v[3]:1); break;
      case "point2D": gl.uniform2f(loc, v[0], v[1]); break;
      case "image": case "audio": case "audioFFT":
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, testTexture(gl));
        gl.uniform1i(loc, unit); unit++;
        break;
      default: gl.uniform1f(loc, Number(v) || 0);
    }
  }
}

function drawOnce(gl, prog, entry, vals, time, w, h){
  gl.viewport(0,0,w,h);
  gl.useProgram(prog);
  const a = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  setUniforms(gl, prog, entry, vals, time, w, h);
  gl.clearColor(0,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// ---------------------------------------------------------------------------
// Thumbnail pass. One shared context, one shader at a time, lazily driven by
// an IntersectionObserver so only cards you actually scroll to get rendered.
// Compile results are recorded — that alone answers "which of these still work".
// ---------------------------------------------------------------------------
// A single WebGL context degrades after a few hundred compile/delete cycles:
// shaders that compile perfectly in a fresh context start failing, which is what
// produced bogus "compile error" badges. Recycling requires a NEW canvas --
// getContext() on the same canvas returns the same context, so reusing it would
// be a silent no-op.
let thumbCanvas = null, thumbGL = null, compilesOnContext = 0;
const CONTEXT_BUDGET = 150;

function freshThumbContext(){
  thumbCanvas = document.createElement("canvas");
  thumbCanvas.width = 224; thumbCanvas.height = 140;
  thumbGL = makeGL(thumbCanvas);
  compilesOnContext = 0;
  TESTTEX = null;              // the test texture belonged to the old context
  return thumbGL;
}

function thumbContext(){
  if (!thumbGL || thumbGL.isContextLost() || compilesOnContext >= CONTEXT_BUDGET) freshThumbContext();
  return thumbGL;
}
freshThumbContext();

const queue = [];
let working = false;

function enqueue(entry, imgEl, badgeEl){
  if (entry._thumbDone) return;
  entry._thumbDone = true;
  queue.push({entry, imgEl, badgeEl});
  pump();
}

// Scrolling fast used to enqueue hundreds of jobs and grind through every one,
// freezing the page. Now: work to a time budget per frame, and drop jobs whose
// card has scrolled away (re-armed so they render if scrolled back to).
const FRAME_BUDGET_MS = 10;
function stillWanted(job){
  const card = document.querySelector('.card[data-id="' + job.entry.id + '"]');
  if (!card) return false;
  const r = card.getBoundingClientRect();
  return r.bottom > -600 && r.top < window.innerHeight + 600;
}

function pump(){
  if (working || !queue.length) return;
  working = true;
  requestAnimationFrame(() => {
    const start = performance.now();
    while (queue.length && performance.now() - start < FRAME_BUDGET_MS){
      const job = queue.shift();
      if (!stillWanted(job)){
        job.entry._thumbDone = false;   // let it be picked up again later
        continue;
      }
      renderThumb(job);
    }
    working = false;
    if (queue.length) requestAnimationFrame(pump);
  });
}

function showThumb(imgEl, url){
  if (!imgEl) return;
  imgEl.src = url; imgEl.hidden = false;
  const ph = imgEl.parentNode.querySelector(".ph");
  if (ph) ph.remove();
}

function attemptThumb(entry){
  const gl = thumbContext();
  if (!gl) throw new Error("WebGL unavailable");
  let prog = null;
  try {
    prog = buildProgram(gl, entry);
    compilesOnContext++;
    const vals = {}; for (const i of (entry.inputs||[])) vals[i.NAME] = defaultFor(i);
    drawOnce(gl, prog, entry, vals, 2.0, thumbCanvas.width, thumbCanvas.height);
    return thumbCanvas.toDataURL("image/jpeg", 0.72);
  } finally {
    if (prog) gl.deleteProgram(prog);
  }
}

function renderThumb({entry, imgEl, badgeEl}){
  if (entry.kind === "vertex"){ entry._skip = "vertex shader — nothing to render"; mark(badgeEl,"ver","vert"); return; }
  // Cached from an earlier render — re-renders after filtering are free.
  if (entry._thumb){ showThumb(imgEl, entry._thumb); return; }

  let url = null, err = null;
  try { url = attemptThumb(entry); }
  catch (e){
    // Retry once on a guaranteed-clean context. A shared context that has
    // compiled a few hundred shaders starts rejecting valid ones, and that is
    // what produced "compile error" on shaders MMV runs happily.
    try { freshThumbContext(); url = attemptThumb(entry); }
    catch (e2){ err = String(e2.message || e2); }
  }

  if (url){
    entry._ok = true; entry._thumb = url;
    showThumb(imgEl, url);
    return;
  }
  entry._ok = false; entry._err = err;
  const d = diagnose(entry, err);
  entry._diag = d;
  mark(badgeEl, d.cls, d.short);
  const ph = imgEl && imgEl.parentNode.querySelector(".ph");
  if (ph){ ph.textContent = d.short; ph.style.color = d.cls === "err" ? "var(--bad)" : "var(--warn)"; }
}

// Separate "the preview can't do this" from "this shader is broken". Most
// failures here are the former — MMV renders multi-pass and is far more
// permissive than a browser's WebGL1, so a red badge would be misleading.
function diagnose(entry, msg){
  const m = String(msg || "");
  if (entry.n_passes > 1 || (entry.persist || []).length){
    return { cls:"warn", short:"multi-pass", note:
      "Renders in " + Math.max(entry.n_passes, 2) + " passes" +
      ((entry.persist || []).length ? " with persistent buffer(s): " + entry.persist.join(", ") : "") +
      ". This catalogue previews a single pass only, so it cannot run here. That is a limit of the preview, not a fault in the shader — MMV runs it fine." };
  }
  // Browser GLSL ES 1.00 restrictions that desktop OpenGL simply does not have.
  // These are preview limitations, not faults in the shader.
  if (/Loop index cannot be|Invalid init declaration|Index expression can only contain const or loop symbols|only supported in|is not supported|Array size must be|integer overflow in array/i.test(m)){
    const why = /Index expression/i.test(m)
      ? "indexes an array with a value the browser cannot prove is constant"
      : /Loop index|Invalid init declaration/i.test(m)
        ? "uses a loop form GLSL ES 1.00 in the browser forbids (non-constant bound, or a modified index)"
        : "uses a GLSL feature the browser's version does not include";
    return { cls:"warn", short:"WebGL1 limit", note:
      "This shader " + why + ". Desktop OpenGL, which MMV uses, has no such restriction — so this is a limitation of the in-browser preview, not a fault in the shader. It very probably runs fine in MMV." };
  }
  if (/undeclared identifier/.test(m)){
    return { cls:"warn", short:"needs host", note:
      "References a name an ISF host provides that this preview does not — usually a render-pass target or an imported image." };
  }
  if (/does not match any VERTEX varying/.test(m)){
    return { cls:"warn", short:"needs .vs", note:
      "Expects a companion vertex shader (.vs) to supply its varyings. The preview substitutes a generated one, which did not satisfy this shader." };
  }
  if (/syntax error|Missing main|Missing '|unexpected/i.test(m)){
    return { cls:"err", short:"malformed", note:
      "The GLSL itself does not parse — this looks like a genuinely broken file (often an incomplete AI conversion), not a preview limitation. MMV will reject it too." };
  }
  return { cls:"err", short:"preview failed", note:
    "Would not compile in the browser, and the reason does not match a known browser-only restriction. " +
    "Worth opening in MMV to see whether it works there before assuming it is broken." };
}

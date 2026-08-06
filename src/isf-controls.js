// Generate a UI control from an ISF INPUT definition.
//
// float -> slider | long -> dropdown honouring VALUES/LABELS
// color -> colour picker | bool/event -> checkbox | point2D -> paired sliders
// image/audio -> placeholder (bound to a test texture by the renderer)
//
// Expects `liveVals` (name -> current value) in scope, as in the catalogue.

function controlFor(inp){
  const d = document.createElement("div"); d.className = "ctl";
  const name = inp.NAME, label = inp.LABEL || name;
  const t = inp.TYPE;

  if (t === "bool" || t === "event"){
    d.className = "ctl cb";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!liveVals[name];
    cb.onchange = () => liveVals[name] = cb.checked ? 1 : 0;
    const sp = document.createElement("span"); sp.textContent = label;
    d.appendChild(cb); d.appendChild(sp); return d;
  }
  if (t === "long"){
    const vals = inp.VALUES || [], labs = inp.LABELS || [];
    d.innerHTML = '<div class="lb"><span>'+esc(label)+'</span></div>';
    const sel = document.createElement("select");
    if (vals.length){
      vals.forEach((v,i) => { const o = document.createElement("option"); o.value = v; o.textContent = labs[i] != null ? labs[i] : v; sel.appendChild(o); });
    } else {
      const lo = inp.MIN|0, hi = inp.MAX|0;
      for (let v=lo; v<=hi; v++){ const o = document.createElement("option"); o.value = v; o.textContent = v; sel.appendChild(o); }
    }
    sel.value = liveVals[name];
    sel.onchange = () => liveVals[name] = parseInt(sel.value, 10);
    d.appendChild(sel); return d;
  }
  if (t === "color"){
    const c = liveVals[name];
    const hex = "#" + [0,1,2].map(i => Math.round(Math.min(1,Math.max(0,c[i]))*255).toString(16).padStart(2,"0")).join("");
    d.innerHTML = '<div class="lb"><span>'+esc(label)+'</span></div>';
    const ci = document.createElement("input"); ci.type = "color"; ci.value = hex;
    ci.oninput = () => {
      const h = ci.value;
      liveVals[name] = [parseInt(h.slice(1,3),16)/255, parseInt(h.slice(3,5),16)/255, parseInt(h.slice(5,7),16)/255, c.length>3?c[3]:1];
    };
    d.appendChild(ci); return d;
  }
  if (t === "point2D"){
    d.innerHTML = '<div class="lb"><span>'+esc(label)+'</span><b></b></div>';
    const out = d.querySelector("b");
    const upd = () => out.textContent = liveVals[name].map(v=>(+v).toFixed(2)).join(", ");
    for (const axis of [0,1]){
      const r = document.createElement("input"); r.type = "range"; r.min = 0; r.max = 1; r.step = 0.005;
      r.value = liveVals[name][axis];
      r.oninput = () => { liveVals[name][axis] = parseFloat(r.value); upd(); };
      d.appendChild(r);
    }
    upd(); return d;
  }
  if (t === "image" || t === "audio" || t === "audioFFT"){
    d.className = "ctl cb";
    d.innerHTML = '<span style="color:var(--dimmer)">'+esc(label)+' &mdash; test pattern</span>';
    return d;
  }
  // float
  const lo = typeof inp.MIN === "number" ? inp.MIN : 0;
  const hi = typeof inp.MAX === "number" ? inp.MAX : 1;
  d.innerHTML = '<div class="lb"><span>'+esc(label)+'</span><b>'+(+liveVals[name]).toFixed(3)+'</b></div>';
  const r = document.createElement("input");
  r.type = "range"; r.min = lo; r.max = hi; r.step = (hi-lo)/500 || 0.001; r.value = liveVals[name];
  const out = d.querySelector("b");
  r.oninput = () => { liveVals[name] = parseFloat(r.value); out.textContent = (+r.value).toFixed(3); };
  d.appendChild(r);
  return d;
}

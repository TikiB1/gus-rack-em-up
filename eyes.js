// For testing only: remembers what the page says, how even the picture runs, and how loud the game is.
(() => {
  const notes = window.gusNotes = [];
  const text = x => { try { return typeof x === "string" ? x : x instanceof Error ? x.message + " | " + (x.stack || "").slice(0, 600) : JSON.stringify(x); } catch (e) { return String(x); } };
  const keep = (kind, words) => { if (notes.length < 600) notes.push(Math.round(performance.now()) + " " + kind + " " + words.map(text).join(" ").slice(0, 1500)); };
  for (const kind of ["log", "info", "warn", "error"]) { const was = console[kind].bind(console); console[kind] = (...words) => { keep(kind, words); was(...words); }; }
  addEventListener("error", e => keep("ERROR", [e.message || "", e.filename || (e.target && e.target.src) || "", e.lineno || ""]), true);
  addEventListener("unhandledrejection", e => keep("REJECTED", [e.reason]));

  // The graphics programs, and what the browser's graphics can do.
  let programs = 0, slowest = 0, waited = 0, gl = null;
  const begun = new WeakMap(), P = window.WebGL2RenderingContext ? WebGL2RenderingContext.prototype : {};
  const hook = (name, f) => { const was = P[name]; if (was) P[name] = function (...a) { return f.call(this, was, a); }; };
  hook("linkProgram", function (was, a) { gl = this; begun.set(a[0], performance.now()); return was.apply(this, a); });
  hook("getProgramParameter", function (was, a) {
    const t = performance.now(), answer = was.apply(this, a), now = performance.now();
    if (a[1] === 0x8B82 && begun.has(a[0])) {
      const all = now - begun.get(a[0]); begun.delete(a[0]); programs++; waited += now - t; slowest = Math.max(slowest, all);
      if (!answer) keep("PROGRAM", [this.getProgramInfoLog(a[0]) || "no reason given"]);
    }
    return answer;
  });
  hook("getShaderParameter", function (was, a) { const answer = was.apply(this, a); if (a[1] === 0x8B81 && !answer) keep("SHADER", [this.getShaderInfoLog(a[0]) || "no reason given"]); return answer; });

  // Time between two pictures.
  let gaps = [], last = 0;
  const tick = t => { if (last) gaps.push(t - last); last = t; if (gaps.length > 4000) gaps.splice(0, 2000); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);

  // What comes out of the speakers.
  const ears = new Map();
  if (window.AudioNode) {
    const join = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...more) {
      if (to instanceof AudioDestinationNode) { let ear = ears.get(this.context); if (!ear) { ear = this.context.createAnalyser(); ear.fftSize = 8192; ears.set(this.context, ear); } join.call(this, ear); }
      return join.call(this, to, ...more);
    };
  }
  const loud = () => [...ears.values()].map(ear => { const b = new Float32Array(ear.fftSize); ear.getFloatTimeDomainData(b); let s = 0; for (const x of b) s += x * x; return ear.context.state + " " + Math.sqrt(s / b.length).toFixed(4); });

  const at = id => document.getElementById(id), shown = id => at(id) && !at(id).hidden;
  window.gusSee = () => {
    const g = gaps; gaps = []; const sorted = [...g].sort((a, b) => a - b), sum = g.reduce((a, b) => a + b, 0), c = at("game");
    const edge = document.createElement("div"); edge.style.cssText = "position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
    document.body.appendChild(edge); const p = getComputedStyle(edge), edges = [p.paddingLeft, p.paddingTop, p.paddingRight, p.paddingBottom].join(" "); edge.remove();
    return {
      born: Math.round(performance.timeOrigin / 1000), age: Math.round(performance.now() / 1000), page: [innerWidth, innerHeight, devicePixelRatio], canvas: c ? [c.width, c.height] : null, edges, body: document.body.className,
      note: at("cover") && at("note") && !at("note").hidden ? at("note").textContent : "", ready: !!at("play") && !at("play").hidden, tip: at("tip") ? at("tip").textContent : "", started: !at("cover"),
      trouble: shown("trouble") ? at("trouble-text").textContent : "", typing: shown("ask"), app: shown("apps"),
      perSecond: sum ? +(g.length / sum * 1000).toFixed(1) : 0, typicalMs: +(sorted[sorted.length >> 1] || 0).toFixed(1), slowMs: +(sorted[Math.floor(sorted.length * .95)] || 0).toFixed(1), worstMs: Math.round(sorted[sorted.length - 1] || 0),
      heapMB: window.gusGame ? Math.round(gusGame.Module.HEAPU8.length / 1048576) : null, programs, slowestProgramMs: Math.round(slowest), waitedMs: Math.round(waited), sound: loud(),
      glError: gl ? gl.getError() : null, lost: gl ? gl.isContextLost() : null, light: localStorage.getItem("gus.light"), notes: notes.length
    };
  };
  window.gusCan = () => {
    if (!gl) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info"), many = f => { try { return [...(gl.getInternalformatParameter(gl.RENDERBUFFER, f, gl.SAMPLES) || [])].join("/"); } catch (e) { return String(e); } };
    return {
      agent: navigator.userAgent, chip: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), extensions: gl.getSupportedExtensions().join(" "), texture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      samples: { RGBA16F: many(gl.RGBA16F), R11F: many(gl.R11F_G11F_B10F), RGBA8: many(gl.RGBA8), SRGB8: many(gl.SRGB8_ALPHA8), D32F: many(gl.DEPTH_COMPONENT32F), D24S8: many(gl.DEPTH24_STENCIL8) },
      secure: isSecureContext, worker: !!(navigator.serviceWorker && navigator.serviceWorker.controller), caches: !!window.caches, wake: !!navigator.wakeLock, audioSession: navigator.audioSession ? navigator.audioSession.type : null, lock: !!(screen.orientation && screen.orientation.lock), full: !!document.documentElement.requestFullscreen
    };
  };
})();

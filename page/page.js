// Everything around the game: loading it, the first tap, sound, notches, and what to do when something goes wrong.
// The game's own side of this is Assets/Scripts/Game/App/BrowserPage.cs.
(function () {
  "use strict";

  const build = window.gusBuild, at = id => document.getElementById(id);
  const canvas = at("game"), cover = at("cover"), play = at("play"), note = at("note");
  const agent = navigator.userAgent;
  const ipad = /Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1;     // it says it is a Mac
  const apple = /iPhone|iPad|iPod/.test(agent) || ipad;
  const phone = apple || /Android/i.test(agent);
  const installed = navigator.standalone === true || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
  let game = null, starting = false, playing = false, inside = false, broken = false;

  // ---- Remembering things --------------------------------------------------------------------------------------

  const memory = {
    get(key) { try { return localStorage.getItem("gus." + key); } catch (e) { return null; } },
    set(key, value) { try { value ? localStorage.setItem("gus." + key, value) : localStorage.removeItem("gus." + key); } catch (e) { } }
  };

  // A phone's browser throws a page out when it uses too much memory, and mostly loads it again at once. So the time is
  // noted every few seconds while the game starts or is played. A fresh note at the start means that it was thrown out.
  // An old one may only mean that somebody closed the browser, so that has to happen twice in a row. For a week the game
  // then starts with the lightest picture.
  const DAY = 86400000, noted = Number(memory.get("open")) || 0;
  const falls = !noted ? 0 : Date.now() - noted < 30000 ? 2 : (Number(memory.get("falls")) || 0) + 1;
  if (falls > 1) memory.set("light", String(Date.now()));
  const light = phone && Date.now() - (Number(memory.get("light")) || 0) < 7 * DAY;
  memory.set("falls", falls ? String(falls) : "");
  memory.set("open", "");
  window.gusLight = light;

  // ---- Progress -------------------------------------------------------------------------------------------------

  const MB = 1048576;
  let loaded = 0, total = 0, shown = 0;

  function progress(share) {
    shown = Math.max(shown, Math.min(1, share));
    at("done").style.width = shown * 100 + "%";
    const eight = at("eight"), way = at("track").clientWidth * shown;
    eight.style.left = shown * 100 + "%";
    eight.style.transform = "rotate(" + way / 17 * 57.3 + "deg)";                 // it rolls as far as it travels
    at("track").setAttribute("aria-valuenow", Math.round(shown * 100));
  }

  function count(bytes) {
    loaded += bytes;
    if (!total) return;
    progress(0.8 * loaded / total);
    note.textContent = loaded < total ? "Loading " + Math.floor(loaded / MB) + " of " + Math.ceil(total / MB) + " MB" : "Setting the table";
  }

  // ---- The files ------------------------------------------------------------------------------------------------
  // They are packed, and named after what is in them. So a copy kept in the browser is never out of date, and the page
  // can unpack them itself wherever it is put online.

  const shelf = window.caches ? caches.open("gus").catch(() => null) : Promise.resolve(null);
  const full = name => new URL(name, document.baseURI).href;
  const size = name => (build.files[name] || [0, 0]);

  async function get(url) {
    for (let again = 0; ; again++) {
      try {
        const answer = await plainFetch(url);
        if (answer.ok) return answer;
        throw new Error(answer.status + " for " + url);
      } catch (e) {
        if (again === 2) throw e;
        await new Promise(r => setTimeout(r, 1200 * (again + 1)));
      }
    }
  }

  /** Brings a packed file from the browser's own store, or from the web, counting as it comes in. */
  async function bring(name) {
    const url = full(name), store = await shelf;
    const kept = store && await store.match(url).catch(() => null);
    if (kept) { count(size(name)[0]); return kept; }
    const before = loaded;
    const answer = await get(url);
    const counted = answer.body.pipeThrough(new TransformStream({ transform(part, on) { count(part.byteLength); on.enqueue(part); } }));
    if (!store) return new Response(counted, { headers: { "X-Open": opened(answer) ? "yes" : "no" } });
    try {
      await store.put(url, new Response(counted, { headers: { "Content-Type": "application/octet-stream", "X-Open": opened(answer) ? "yes" : "no" } }));
      const saved = await store.match(url);
      if (saved) return saved;
    } catch (e) { console.warn("Could not keep " + name + ": " + e); }
    loaded = before + size(name)[0];
    return get(url);
  }

  // Some web servers say that a file is packed. The browser has then unpacked it by itself.
  const opened = answer => answer.headers.get("Content-Encoding") === "gzip" || answer.headers.get("X-Open") === "yes";

  function unpack(name, answer, type) {
    const headers = { "Content-Type": type }, open = size(name)[1];
    if (open) headers["Content-Length"] = open;
    const packed = /\.gz$/.test(name) && !opened(answer);
    return new Response(packed ? answer.body.pipeThrough(new DecompressionStream("gzip")) : answer.body, { headers });
  }

  // Unity's loader asks for the packed files by name. It gets them unpacked.
  const plainFetch = window.fetch.bind(window), served = {};
  window.fetch = function (what, how) {
    const url = full(typeof what === "string" ? what : what.url || String(what));
    return served[url] ? served[url]() : plainFetch(what, how);
  };

  function serve(name, type) {
    let first = bring(name);
    first.catch(() => { });
    served[full(name)] = () => { const answer = first || bring(name); first = null; return answer.then(a => unpack(name, a, type)); };
  }

  /** Throws away files of older versions. */
  async function tidy() {
    const store = await shelf;
    if (!store || !Object.keys(build.files).length) return;
    const now = new Set(Object.keys(build.files).map(full));
    for (const kept of await store.keys())
      if (/\/(Build|StreamingAssets)\//.test(kept.url) && !now.has(kept.url)) store.delete(kept);
  }

  // ---- Sound ----------------------------------------------------------------------------------------------------
  // Browsers stay silent until the first tap. Phones also stop the sound when a call comes in.

  const speakers = [], Speaker = window.AudioContext || window.webkitAudioContext;
  if (Speaker) {
    window.AudioContext = class extends Speaker { constructor(...how) { super(...how); speakers.push(this); } };
    // Like any game on an iPhone: silent when the phone is, and other people's music may go on playing.
    if (navigator.audioSession) try { navigator.audioSession.type = "ambient"; } catch (e) { }
  }
  const sound = () => speakers.forEach(s => { if (s.state !== "running" && s.state !== "closed") s.resume().catch(() => { }); });
  for (const kind of ["touchend", "mouseup", "keydown"]) addEventListener(kind, () => { if (playing && !document.hidden) sound(); }, { capture: true, passive: true });

  // ---- The screen -----------------------------------------------------------------------------------------------

  let upright = false, away = false, edges = "", shownAt = -9999;
  const ruler = document.createElement("div");
  ruler.style.cssText = "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(ruler);

  function send(what, text) {
    if (!game || broken) return;
    text === undefined ? game.SendMessage("Game", what) : game.SendMessage("Game", what, text);
  }

  function fit() {
    const writing = document.activeElement;
    if (writing && /^(INPUT|TEXTAREA)$/.test(writing.tagName)) return;             // the phone's keyboard is open
    const w = innerWidth, h = innerHeight;
    upright = phone && h > w;
    document.body.classList.toggle("upright", upright && playing);
    canvas.style.width = (upright ? h : w) + "px";
    canvas.style.height = (upright ? w : h) + "px";
    if (!upright) {
      const p = getComputedStyle(ruler), part = (side, of) => (parseFloat(p["padding" + side]) / of).toFixed(4);
      const now = [part("Left", w), part("Top", h), part("Right", w), part("Bottom", h)].join(",");
      if (game && now !== edges) send("PageEdges", edges = now);
    }
    step();
    // Gus only says hello to somebody who can see him.
    if (playing && !inside && !upright) { inside = true; send("PageEntered"); }
  }
  // Phones report the new size a little late after they are turned.
  const refit = () => [0, 120, 400, 1000].forEach(ms => setTimeout(fit, ms));
  addEventListener("resize", refit);
  addEventListener("orientationchange", refit);

  /** Stops the game while nobody can see it, and carries on after. */
  function step() {
    const gone = document.hidden || (upright && playing);
    if (gone === away) return;
    away = gone;
    if (gone) { send("PageHidden"); speakers.forEach(s => s.suspend().catch(() => { })); }
    else { sound(); send("PageShown"); stayAwake(); }
    mark();
  }
  const busy = () => (starting || playing) && !document.hidden && !broken;
  const mark = () => memory.set("open", busy() ? String(Date.now()) : "");
  setInterval(() => { if (busy()) mark(); }, 4000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) shownAt = performance.now(); step(); mark(); });
  addEventListener("pagehide", () => { send("PageHidden"); memory.set("open", ""); });
  addEventListener("pageshow", e => { if (e.persisted) { away = true; step(); mark(); } });

  async function stayAwake() {
    if (playing && !document.hidden && navigator.wakeLock) try { await navigator.wakeLock.request("screen"); } catch (e) { }
  }

  function fillScreen() {
    const root = document.documentElement;
    // An iPhone has no such thing, and an iPad leaves it again when somebody draws the cue back.
    if (!phone || apple || installed || !root.requestFullscreen) return;
    root.requestFullscreen({ navigationUI: "hide" }).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock("landscape")).catch(() => { });
  }

  // No zooming by accident in the middle of a shot.
  for (const kind of ["gesturestart", "gesturechange", "dblclick"]) document.addEventListener(kind, e => e.preventDefault(), { passive: false });
  document.addEventListener("contextmenu", e => { if (e.target === canvas) e.preventDefault(); });

  // ---- When something goes wrong ---------------------------------------------------------------------------------

  function fail(why) {
    console.error(why);
    if (broken) return;
    why = String(why && why.message || why);
    const kept = " What you have earned is saved. A match that was under way starts over.";
    let text = "Something went wrong." + kept;
    if (/WebGL|WebAssembly|DecompressionStream|TransformStream/i.test(why) && !/lost/.test(why))
      text = apple ? "This needs iOS 16.4 or newer. You can update in Settings, General, Software Update." : "This browser is too old for the game. Please update it, or try Chrome or Edge.";
    else if (/while away/.test(why)) text = "Your phone put the game away while you were gone." + kept;
    else if (/memory|allocat|lost/i.test(why)) {
      text = "The browser ran out of room. Closing other tabs and apps helps. The game will start again with a lighter picture.";
      if (phone) memory.set("light", String(Date.now()));
    }
    else if (!game && /fetch|network|load|for http/i.test(why)) text = "The game could not be loaded. Please check your connection.";
    broken = true;
    memory.set("open", "");
    at("trouble-text").textContent = text;
    at("trouble").hidden = false;
    at("again").focus();
  }
  at("again").onclick = () => location.reload();
  // Phones may take the picture away while somebody is in another app. That says nothing about how heavy the game is.
  canvas.addEventListener("webglcontextlost", () => fail(document.hidden || performance.now() - shownAt < 3000 ? "Closed while away" : "The picture was lost"));

  /** Unity would put up a box for every slip. Only what stops the game is worth a message. */
  function slip(message) {
    if (/out of bounds|unreachable|out of memory|could not allocate|null function|signature mismatch|abort|table index/i.test(message)) fail(message);
    else console.warn(message);
    return true;
  }

  // ---- The app for friends ---------------------------------------------------------------------------------------

  window.gusApps = () => { at("apps").hidden = false; at("apps-close").focus(); };
  at("apps-close").onclick = () => { at("apps").hidden = true; canvas.focus(); };

  // ---- Typing ---------------------------------------------------------------------------------------------------
  // A phone only brings up its keyboard for a text box that belongs to the page. So names are typed here.

  const words = at("ask-words");
  window.gusTypes = phone || matchMedia("(pointer: coarse)").matches;
  window.gusAsk = (title, hint, text, limit) => {
    at("ask-title").textContent = title;
    at("ask-note").textContent = hint;
    words.value = text;
    words.maxLength = limit;
    at("ask").hidden = false;
    // An iPhone may want a tap on the box before it shows the keyboard.
    words.focus({ preventScroll: true });
    words.select();
  };
  function typed(text) {
    if (at("ask").hidden) return;
    words.blur();
    at("ask").hidden = true;
    scrollTo(0, 0);
    canvas.focus();
    refit();
    text === null ? send("PageNotTyped") : send("PageTyped", text);
  }
  at("ask-form").onsubmit = e => { e.preventDefault(); typed(words.value); };
  at("ask-no").onclick = () => typed(null);
  words.onkeydown = e => { if (e.key === "Escape") typed(null); };

  // ---- Start ----------------------------------------------------------------------------------------------------

  const ready = new Promise(done => window.gusReady = done);

  async function start() {
    if (!window.DecompressionStream || !window.TransformStream) throw new Error("No DecompressionStream");
    if (ipad) Object.defineProperty(navigator, "appVersion", { get: () => agent.replace("Mozilla/", "") + " Mobile" });
    for (const name of [build.data, build.framework, build.code]) total += size(name)[0];
    serve(build.data, "application/octet-stream");
    serve(build.code, "application/wasm");
    const framework = await unpack(build.framework, await bring(build.framework), "text/javascript").blob();

    await new Promise((done, stop) => {
      const script = document.createElement("script");
      script.src = build.loader;
      script.onload = done;
      script.onerror = () => stop(new Error("Could not load " + build.loader));
      document.body.appendChild(script);
    });
    fit();
    starting = true;
    mark();
    const big = Math.max(innerWidth, innerHeight);
    game = await createUnityInstance(canvas, {
      dataUrl: build.data,
      frameworkUrl: URL.createObjectURL(framework),
      codeUrl: build.code,
      streamingAssetsUrl: "StreamingAssets",
      companyName: build.company, productName: build.product, productVersion: build.version,
      devicePixelRatio: Math.min(devicePixelRatio || 1, light ? 1.25 : 2, Math.max(1, 2560 / big)),
      autoSyncPersistentDataPath: true,
      showBanner: (text, kind) => kind === "error" ? fail(text) : console.warn(text),
      errorHandler: slip
    }, share => { if (share === 1) progress(0.88); });
    progress(0.93);
    await ready;
    starting = false;
    mark();
    progress(1);
    fit();
    at("track").hidden = note.hidden = true;
    play.textContent = phone ? "TAP TO PLAY" : "CLICK TO PLAY";
    play.hidden = false;
    if (!phone) play.focus();
    tidy().catch(() => { });
    if (navigator.serviceWorker) navigator.serviceWorker.register("sw.js").catch(() => { });
  }

  play.onclick = () => {
    if (playing) return;
    playing = true;
    sound();
    fillScreen();
    stayAwake();
    mark();
    fit();
    cover.classList.add("away");
    setTimeout(() => cover.remove(), 800);
    canvas.focus();
  };

  const share = '<svg viewBox="0 0 15 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Share"><path d="M7.500 11V1.500M4.500 4.200l3-3 3 3M4.500 7H2v9.500h11V7h-2.500"/></svg>';
  at("tip").innerHTML = apple ? "To hear Gus, switch silent mode off." + (installed ? "" : "<br>For the full screen, tap " + share + " then <b>Add to Home Screen</b>.")
    : phone ? "Best with the phone held sideways and the sound on."
    : 'Mouse, keyboard or controller. There is also <a href="https://github.com/TikiB1/gus-rack-em-up">an app for Windows and Android</a>.';

  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { });
  addEventListener("unhandledrejection", e => { if (!game) console.warn(e.reason); });
  fit();
  start().catch(fail);
})();

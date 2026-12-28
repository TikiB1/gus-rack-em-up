// For testing only: plays the game by itself with pretend fingers, and tells the test program what it sees.
// It needs no remote control of the browser. The test program takes the pictures.
(() => {
  const asked = new URLSearchParams(location.search);
  if (!asked.has("robot")) return;
  const wait = ms => new Promise(r => setTimeout(r, ms)), at = id => document.getElementById(id), C = () => at("game");
  const tell = (what, body) => fetch("/robot/" + what, { method: "POST", body: body || "" }).then(r => r.text()).catch(e => "no answer: " + e);
  const say = (...words) => tell("say", words.map(w => typeof w === "string" ? w : JSON.stringify(w)).join(" "));
  const trouble = () => at("trouble") && !at("trouble").hidden;
  let id = 1;

  // Where things are, in the game's own measure: 1080 from top to bottom, counted from the edges that the notch leaves free.
  function screen() {
    const r = C().getBoundingClientRect(), e = gusSee().edges.split(" ").map(parseFloat), u = r.height / 1080, side = Math.max(e[0], e[2]);
    return { r, u, left: side, top: e[1], right: r.width - side, bottom: r.height - e[3], cx: r.width / 2, cy: (e[1] + r.height - e[3]) / 2 };
  }
  const spot = {
    play: s => [s.right - 348 * s.u, s.top + .424 * (s.bottom - s.top)], rack: s => [s.cx, s.bottom - 72 * s.u], pause: s => [s.left + 77 * s.u, s.top + 104 * s.u],
    giveUp: s => [s.cx, s.cy + 270 * s.u], sure: s => [s.cx + 152 * s.u, s.cy + 97 * s.u], menu: s => [s.cx - 145 * s.u, s.cy + 283 * s.u],
    pull: s => [s.left + 77 * s.u, s.cy], pulled: s => [s.left + 77 * s.u, s.cy + 324 * s.u]
  };
  const where = name => { const s = screen(), [x, y] = spot[name](s); return [x / s.r.width, y / s.r.height]; };
  // Places are shares 0 to 1 of the game's picture.
  const finger = (n, x, y) => { const r = C().getBoundingClientRect(), cx = r.left + x * r.width, cy = r.top + y * r.height; return new Touch({ identifier: n, target: C(), clientX: cx, clientY: cy, pageX: cx, pageY: cy, screenX: cx, screenY: cy, radiusX: 9, radiusY: 9, force: .5 }); };
  const send = (kind, all, changed) => C().dispatchEvent(new TouchEvent(kind, { bubbles: true, cancelable: true, touches: all, targetTouches: all, changedTouches: changed }));
  async function tap(x, y) { const f = finger(id++, x, y); send("touchstart", [f], [f]); await wait(130); send("touchend", [], [f]); }
  async function drag(points, ms = 900, hold = 200) {
    const n = id++; let f = finger(n, ...points[0]); send("touchstart", [f], [f]); await wait(80);
    const steps = Math.max(6, Math.round(ms / 30));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps * (points.length - 1), k = Math.min(points.length - 2, Math.floor(t)), u = t - k, a = points[k], b = points[k + 1];
      f = finger(n, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u); send("touchmove", [f], [f]); await wait(ms / steps);
    }
    await wait(hold); send("touchend", [], [f]);
  }

  const see = label => say(label, gusSee());
  async function shot(name) { const heavy = await tell("shot/" + encodeURIComponent(name)); await say("picture " + name + " | " + heavy, gusSee()); if (trouble()) throw new Error("the game stopped"); }
  const room = name => gusGame.SendMessage("Venue", "Show", "venue_" + name);

  async function turn(way) {
    for (let n = 0; n < 4; n++) {
      if (innerWidth > innerHeight === (way === "landscape")) break;
      await tell("turn/" + way + "/" + n);
      for (let i = 0; i < 20 && innerWidth > innerHeight !== (way === "landscape"); i++) await wait(200);
    }
    await wait(1200);
    await say("turned to " + way + ":", [innerWidth, innerHeight]);
    // A phone that cannot be turned shows the game in a wide window inside a page of its own.
    if (way === "landscape" && innerWidth < innerHeight && window === top) { await say("cannot be turned, so a wide window is used"); location.href = "/wide.html"; await wait(60000); }
  }

  async function begin() {
    await say("page opened", { page: [innerWidth, innerHeight, devicePixelRatio], agent: navigator.userAgent });
    for (let i = 0; i < 400 && !(at("play") && !at("play").hidden) && !trouble(); i++) await wait(250);
    await see(trouble() ? "TROUBLE while loading" : "ready");
    if (trouble()) throw new Error("the game stopped while loading");
  }

  async function first() {
    await begin();
    await say("the browser can", gusCan());
    await turn("landscape");
    await shot("ready to play");
    at("play").click();
    await wait(5000);
    await shot("hello");
    await wait(16000);
    await shot("menu");
    await tap(...where("play")); await wait(2500);
    await shot("play page");
    await tap(...where("rack")); await wait(9000);
    await shot("match");
    await drag([[.6, .7], [.66, .6]], 900, 100); await wait(800);
    await shot("aimed");
    await drag([where("pull"), where("pulled")], 900, 200); await wait(1500);
    await shot("break");
    await wait(10000);
    await shot("after the break");
    await wait(9000);
    await shot("the other player");
    // Out through the pause menu, then a look at every room.
    await tap(...where("pause")); await wait(1500); await shot("pause");
    await tap(...where("giveUp")); await wait(1200); await shot("sure"); await tap(...where("sure")); await wait(6000);
    await shot("result");
    await tap(...where("menu")); await wait(3000);
    await shot("menu again");
    for (const name of ["neon", "luxury", "mansion", "arena", "underground", "neighborhood"]) { room(name); await wait(7000); await shot("room " + name); }
    await say("first visit is over, now the second start");
    location.href = location.pathname + "?robot=2";
  }

  async function second() {
    await begin();
    await shot("second start");
    at("play").click();
    await wait(6000);
    await shot("second hello");
    await turn("portrait");
    await shot("held upright");
  }

  addEventListener("load", async () => {
    try { await (asked.get("robot") === "2" ? second() : first()); }
    catch (e) { await say("ROBOT STOPPED:", String(e && e.message || e)); await tell("shot/trouble"); }
    await tell("notes", (window.gusNotes || []).join("\n"));
    if (asked.get("robot") === "2" || trouble()) await tell("done");
    else if (!location.search.includes("robot=2")) await say("waiting for the next page");
  });
})();

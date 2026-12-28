#!/usr/bin/env python3
"""Plays the game in Safari on a simulated iPhone, and keeps pictures and numbers. For testing only.
usage: test.py "iPhone 17" 27.2 FOLDER_WITH_THE_GAME FOLDER_FOR_THE_RESULTS"""
import functools, glob, http.server, json, os, re, shutil, subprocess, sys, threading, time, traceback, urllib.error, urllib.request

PHONE, IOS, SITE, OUT = sys.argv[1:5]
HERE = os.path.dirname(os.path.abspath(__file__))
PORT, DRIVER = 8142, 4444
os.makedirs(OUT, exist_ok=True)
report = open(os.path.join(OUT, "report.txt"), "a", encoding="utf-8")
begun = time.time()


def say(*words):
    line = "%6.1f  %s" % (time.time() - begun, " ".join(str(w) for w in words))
    print(line, flush=True)
    report.write(line + "\n")
    report.flush()


def run(*cmd, seconds=120, quiet=False):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=seconds, errors="replace")
        if p.returncode and not quiet:
            say("  !", " ".join(cmd)[:140], "->", p.returncode, (p.stderr or p.stdout).strip()[-500:])
        return p.stdout
    except subprocess.TimeoutExpired:
        say("  ! too slow:", " ".join(cmd)[:140])
        return ""


class Web(http.server.SimpleHTTPRequestHandler):
    """The game's page, with the test's eyes in front of its script."""
    protocol_version = "HTTP/1.1"
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".gz": "application/gzip", ".wasm": "application/wasm", ".js": "text/javascript", ".webp": "image/webp", ".webmanifest": "application/manifest+json", ".bundle": "application/octet-stream", ".json": "application/json"}

    def end_headers(self):
        self.send_header("Cache-Control", "max-age=0, must-revalidate")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/page/page.js":
            code = open(os.path.join(HERE, "eyes.js"), "rb").read()
            code += open(os.path.join(SITE, "page", "page.js"), "rb").read().replace(b"game = await createUnityInstance(", b"game = window.gusGame = await createUnityInstance(")
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(code)))
            self.end_headers()
            self.wfile.write(code)
        else:
            super().do_GET()

    def log_message(self, form, *a):
        pass


class Safari:
    def __init__(self, udid):
        want = {"browserName": "Safari", "platformName": "iOS", "pageLoadStrategy": "none", "safari:useSimulator": True, "safari:deviceUDID": udid}
        self.id = None
        self.id = self.ask("POST", "/session", {"capabilities": {"alwaysMatch": want}}, 400)["sessionId"]

    def ask(self, how, where, body=None, seconds=90):
        data = None if body is None else json.dumps(body).encode()
        way = "http://127.0.0.1:%d%s%s" % (DRIVER, "/session/" + self.id if self.id else "", where)
        try:
            with urllib.request.urlopen(urllib.request.Request(way, data, {"Content-Type": "application/json"}, method=how), timeout=seconds) as a:
                return json.load(a)["value"]
        except urllib.error.HTTPError as e:
            raise RuntimeError("%s %s: %s" % (how, where, e.read().decode(errors="replace")[:700]))

    def js(self, code, *args):
        return self.ask("POST", "/execute/sync", {"script": code, "args": list(args)})

    def press(self, css):
        e = self.ask("POST", "/element", {"using": "css selector", "value": css})
        self.ask("POST", "/element/%s/click" % list(e.values())[0], {})

    def write(self, css, text):
        e = self.ask("POST", "/element", {"using": "css selector", "value": css})
        self.ask("POST", "/element/%s/value" % list(e.values())[0], {"text": text})

    def finger(self, moves):
        self.ask("POST", "/actions", {"actions": [{"type": "pointer", "id": "finger", "parameters": {"pointerType": "touch"}, "actions": moves}]})

    def place(self, x, y):
        """Shares 0 to 1 of the game's picture, in the page's own measure."""
        left, top, w, h = self.js("const r = document.getElementById('game').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]")
        return {"type": "pointerMove", "origin": "viewport", "x": round(left + x * w), "y": round(top + y * h)}

    def tap(self, x, y, ms=120):
        self.finger([{**self.place(x, y), "duration": 0}, {"type": "pointerDown", "button": 0}, {"type": "pause", "duration": ms}, {"type": "pointerUp", "button": 0}])

    def drag(self, points, ms=700, hold=0):
        moves = [{**self.place(*points[0]), "duration": 0}, {"type": "pointerDown", "button": 0}, {"type": "pause", "duration": 80}]
        steps = 8
        for a, b in zip(points, points[1:]):
            moves += [{**self.place(a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps), "duration": ms // (steps * (len(points) - 1))} for i in range(1, steps + 1)]
        self.finger(moves + [{"type": "pause", "duration": hold}, {"type": "pointerUp", "button": 0}])


udid = None
number = 0


def shot(name):
    global number
    number += 1
    file = os.path.join(OUT, "%02d_%s.jpg" % (number, re.sub(r"\W+", "_", name)))
    run("xcrun", "simctl", "io", udid, "screenshot", "--type=jpeg", file, seconds=60)
    if os.path.exists(file):
        run("sips", "-Z", "1500", "-s", "formatOptions", "75", file, "--out", file)


def mac(name):
    """The Mac's own screen, to see what the simulator's window is up to."""
    file = os.path.join(OUT, "mac_%s.jpg" % name)
    run("screencapture", "-x", "-t", "jpg", file, seconds=30)
    if os.path.exists(file):
        run("sips", "-Z", "1400", "-s", "formatOptions", "60", file, "--out", file)


def weight():
    """What the page's programs hold in memory, counted the way iOS counts it."""
    found = []
    for line in run("ps", "-axo", "pid=,rss=,command=").splitlines():
        m = re.match(r"\s*(\d+)\s+(\d+)\s+(.*)", line)
        if m and re.search(r"WebKit\.(WebContent|GPU)", m[3]) and ("Simulator" in m[3] or "Runtimes" in m[3] or "simruntime" in m[3]):
            f = re.search(r"[Ff]ootprint: ([\d.]+ \w+)", run("sudo", "footprint", m[1], seconds=60, quiet=True))
            found.append("%s %s (in use %d MB)" % ("page" if "WebContent" in m[3] else "graphics", f[1] if f else "?", int(m[2]) // 1024))
    return ", ".join(found)


def rotate(s, way):
    wide = way == "landscape"
    ways = [
        ("keys", ["osascript", "-e", 'tell application "Simulator" to activate', "-e", "delay 0.7", "-e", 'tell application "System Events" to key code %d using command down' % (123 if wide else 124)]),
        ("menu", ["osascript", "-e", 'tell application "System Events" to tell process "Simulator" to click menu item "%s" of menu 1 of menu item "Orientation" of menu "Device" of menu bar 1' % ("Landscape Left" if wide else "Portrait")]),
    ]
    for name, cmd in ways:
        run(*cmd, seconds=60)
        for _ in range(12):
            time.sleep(0.5)
            w, h = s.js("return [innerWidth, innerHeight]")
            if (w > h) == wide:
                time.sleep(1.5)
                say("turned to", way, "by", name)
                return
    try:
        s.ask("POST", "/orientation", {"orientation": way.upper()})
        say("turned to", way, "by the browser's driver")
    except Exception as e:
        say("could not turn to", way, e)
        mac("turn")


def see(s, what):
    try:
        say(what, json.dumps(s.js("return window.gusSee ? gusSee() : {title: document.title, url: location.href}")))
    except Exception as e:
        say(what, "cannot see the page:", e)


def step(s, name, a):
    if name == "go":
        s.ask("POST", "/url", {"url": a[0]})
        time.sleep(1)
    elif name == "until":
        end, before = time.time() + a[1], None
        while time.time() < end:
            try:
                now = s.js("return window.gusSee ? gusSee() : {}")
                if now.get("note") != before:
                    before = now.get("note")
                    say("   page says:", before)
                if now.get(a[0]) or now.get("trouble"):
                    break
            except Exception as e:
                say("   no answer yet:", str(e)[:200])
            time.sleep(0.5)
        else:
            say("   gave up waiting for", a[0])
    elif name == "wait":
        time.sleep(a[0])
        return
    elif name == "press":
        s.press(a[0])
        time.sleep(a[1] if len(a) > 1 else 1)
    elif name == "write":
        s.write(a[0], a[1])
        time.sleep(1)
    elif name == "tap":
        s.tap(a[0], a[1])
        time.sleep(a[2] if len(a) > 2 else 2)
    elif name == "drag":
        s.drag(a[0], a[1], a[2])
        time.sleep(a[3] if len(a) > 3 else 1)
    elif name == "turn":
        rotate(s, a[0])
    elif name == "shot":
        shot(a[0])
        say("picture", number, a[0], "| memory:", weight())
    elif name == "js":
        say("answer:", json.dumps(s.js(a[0]))[:3000])
        return
    elif name == "mac":
        mac(a[0])
        return
    see(s, name + " " + json.dumps(a)[:90])


def main():
    global udid
    say(PHONE, "iOS", IOS)
    found = json.loads(run("xcrun", "simctl", "list", "devices", "available", "-j"))["devices"]
    exact = [d for r, all in found.items() if r.endswith("iOS-" + IOS.replace(".", "-")) for d in all if d["name"] == PHONE]
    other = [d for r, all in sorted(found.items()) if "iOS" in r for d in all if d["name"] == PHONE]
    if not exact:
        say("no such phone; there are:", {r.split(".")[-1]: [d["name"] for d in all] for r, all in found.items()})
    udid = (exact or other[-1:])[0]["udid"]

    threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Web, directory=SITE)).serve_forever, daemon=True).start()
    run("xcrun", "simctl", "boot", udid)
    run("open", "-a", "Simulator", "--args", "-CurrentDeviceUDID", udid)
    run("xcrun", "simctl", "bootstatus", udid, "-b", seconds=600)
    say("the phone is on")
    run("sudo", "safaridriver", "--enable")
    driver = subprocess.Popen(["safaridriver", "-p", str(DRIVER), "--diagnose"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(2)

    s = None
    for again in range(3):
        try:
            s = Safari(udid)
            break
        except Exception as e:
            say("Safari did not start:", e)
            time.sleep(10)
    if s is None:
        # At least see whether the page comes up at all.
        run("xcrun", "simctl", "openurl", udid, "http://localhost:%d/" % PORT)
        for wait in (20, 40, 60):
            time.sleep(wait)
            shot("without_driver")
            say("memory:", weight())
        mac("without_driver")
        return
    say("Safari is on")

    for name, *a in json.load(open(os.path.join(HERE, "plan.json"), encoding="utf-8")):
        try:
            step(s, name, a)
        except Exception as e:
            say("  !", name, a, e)
            shot("trouble_" + name)
            see(s, "after the trouble")

    try:
        for note in s.js("return window.gusNotes || []"):
            say("note", note)
    except Exception as e:
        say("no notes:", e)
    driver.terminate()


try:
    main()
except Exception:
    say(traceback.format_exc())
finally:
    for f in glob.glob(os.path.expanduser("~/Library/Logs/DiagnosticReports/*.ips"))[:8]:
        say("crash report:", os.path.basename(f))
        shutil.copy(f, OUT)
    if udid:
        log = run("xcrun", "simctl", "spawn", udid, "log", "show", "--last", "12m", "--style", "compact", "--predicate", '(process CONTAINS "WebContent" OR process CONTAINS "WebKit.GPU" OR process == "MobileSafari") AND messageType >= 16', seconds=120, quiet=True)
        open(os.path.join(OUT, "errors.txt"), "w", encoding="utf-8").write(log[-600000:])
    say("done")

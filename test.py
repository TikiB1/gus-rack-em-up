#!/usr/bin/env python3
"""Opens the game in Safari on a simulated iPhone, where it plays by itself, and keeps pictures and numbers. For testing only.
usage: test.py "iPhone 17" 27.2 FOLDER_WITH_THE_GAME FOLDER_FOR_THE_RESULTS"""
import functools, glob, http.server, json, os, re, shutil, subprocess, sys, threading, time, traceback, urllib.parse

PHONE, IOS, SITE, OUT = sys.argv[1:5]
HERE = os.path.dirname(os.path.abspath(__file__))
PORT = 8142
os.makedirs(OUT, exist_ok=True)
report = open(os.path.join(OUT, "report.txt"), "a", encoding="utf-8")
begun = time.time()
lock, finished = threading.RLock(), threading.Event()
udid, number, opened, heard, app = None, 0, 0, time.time(), None


def say(*words):
    with lock:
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


def shot(name):
    global number
    with lock:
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
        if m and re.search(r"WebKit\.(WebContent|GPU)", m[3]) and ("Simulator" in m[3] or "Runtimes" in m[3] or "simruntime" in m[3]) and int(m[2]) > 60000:
            f = re.search(r"[Ff]ootprint: ([\d.]+ \w+)", run("sudo", "footprint", m[1], seconds=60, quiet=True))
            found.append("%s %s (in use %d MB)" % ("page" if "WebContent" in m[3] else "graphics", f[1] if f else "?", int(m[2]) // 1024))
    return "memory: " + ", ".join(found)


def turn(way, how):
    """Turns the phone by the simulator's keys, then by its menu."""
    wide = way == "landscape"
    name = os.path.basename(app)[:-4] if app else "Simulator"
    if how % 2 == 0:
        run("osascript", "-e", 'tell application "%s" to activate' % name, "-e", "delay 0.7", "-e", 'tell application "System Events" to key code %d using command down' % (123 if wide else 124), seconds=60)
    else:
        run("osascript", "-e", 'tell application "System Events" to tell process "%s" to click menu item "%s" of menu 1 of menu item "Orientation" of menu "Device" of menu bar 1' % (name, "Landscape Left" if wide else "Portrait"), seconds=60)
    if how == 3:
        mac("turn")


class Web(http.server.SimpleHTTPRequestHandler):
    """The game's page, with the test's eyes and hands in front of its script."""
    protocol_version = "HTTP/1.1"
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".gz": "application/gzip", ".wasm": "application/wasm", ".js": "text/javascript", ".webp": "image/webp", ".webmanifest": "application/manifest+json", ".bundle": "application/octet-stream", ".json": "application/json"}

    def end_headers(self):
        self.send_header("Cache-Control", "max-age=0, must-revalidate")
        super().end_headers()

    def answer(self, body, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        where = self.path.split("?")[0]
        if where == "/page/page.js":
            code = b"".join(open(os.path.join(HERE, f), "rb").read() for f in ("eyes.js", "robot.js"))
            code += open(os.path.join(SITE, "page", "page.js"), "rb").read().replace(b"game = await createUnityInstance(", b"game = window.gusGame = await createUnityInstance(")
            self.answer(code, "text/javascript")
        elif where in ("/wide.html", "/uniform.html"):
            self.answer(open(HERE + where, "rb").read(), "text/html")
        else:
            super().do_GET()

    def do_POST(self):
        global opened, heard
        heard = time.time()
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode(errors="replace")
        parts = [urllib.parse.unquote(p) for p in self.path.split("/")[2:]]
        reply = "ok"
        try:
            if parts[0] == "say":
                say(body)
                if body.startswith("page opened"):
                    opened += 1
                    if opened > 5:
                        say("the page keeps starting again")
                        finished.set()
            elif parts[0] == "shot":
                shot(parts[1])
                reply = weight()
            elif parts[0] == "turn":
                turn(parts[1], int(parts[2]))
            elif parts[0] == "notes":
                for line in body.splitlines():
                    if line.strip() and "memorysetup" not in line:
                        say("note", line)
            elif parts[0] == "done":
                finished.set()
        except Exception:
            say(traceback.format_exc())
        self.answer(reply.encode(), "text/plain")

    def log_message(self, form, *a):
        pass


def main():
    global udid, app, heard
    say(PHONE, "iOS", IOS)
    tools = run("xcode-select", "-p").strip()
    apps = glob.glob(tools + "/Applications/*.app") + glob.glob("/Applications/Xcode*.app/Contents/Developer/Applications/*.app")
    say("tools:", tools, "| programs:", sorted(set(os.path.basename(a) for a in apps)))
    app = next((a for a in apps if re.search("Simulator|Device", os.path.basename(a))), None)

    found = json.loads(run("xcrun", "simctl", "list", "devices", "available", "-j"))["devices"]
    exact = [d for r, all in found.items() if r.endswith("iOS-" + IOS.replace(".", "-")) for d in all if d["name"] == PHONE]
    other = [d for r, all in sorted(found.items()) if "iOS" in r for d in all if d["name"] == PHONE]
    if not exact:
        say("no such phone; there are:", {r.split(".")[-1]: [d["name"] for d in all] for r, all in found.items()})
    udid = (exact or other[-1:])[0]["udid"]

    threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Web, directory=SITE)).serve_forever, daemon=True).start()
    run("xcrun", "simctl", "boot", udid)
    if app:
        run("open", "-a", app, "--args", "-CurrentDeviceUDID", udid)
    run("xcrun", "simctl", "bootstatus", udid, "-b", seconds=600)
    say("the phone is on")
    time.sleep(5)
    heard = time.time()
    run("xcrun", "simctl", "openurl", udid, "http://localhost:%d/uniform.html" % PORT)
    again = 0
    while not finished.wait(2):
        if time.time() - heard > 100:
            say("nothing heard from the page for a while")
            shot("silence")
            say(weight())
            again += 1
            heard = time.time()
            if again > 2:
                break
            run("xcrun", "simctl", "openurl", udid, "http://localhost:%d/?robot=1" % PORT)
        if time.time() - begun > 1500:
            say("out of time")
            break


try:
    main()
except Exception:
    say(traceback.format_exc())
finally:
    for f in sorted(glob.glob(os.path.expanduser("~/Library/Logs/DiagnosticReports/*.ips")), key=os.path.getmtime)[-10:]:
        if os.path.getmtime(f) > begun:
            say("crash report:", os.path.basename(f))
            shutil.copy(f, OUT)
    if udid:
        log = run("xcrun", "simctl", "spawn", udid, "log", "show", "--last", "6m", "--style", "compact", "--predicate", '(process CONTAINS "WebContent" OR process CONTAINS "WebKit.GPU" OR process == "MobileSafari") AND messageType >= 16', seconds=90, quiet=True)
        open(os.path.join(OUT, "errors.txt"), "w", encoding="utf-8").write(log[-300000:])
    say("done")

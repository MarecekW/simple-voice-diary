#!/usr/bin/env python3
"""Drives the app on the Android emulator over adb, for checking screens by hand or from a script.

  emu.py launch                 start the app fresh
  emu.py texts                  print every visible text and label
  emu.py wait "Some text" [s]   wait until a text is on screen (default 20 s)
  emu.py tap "Some text"        tap the element with that text or label
  emu.py type "text"            type into the focused field
  emu.py key ESCAPE|ENTER|HOME  press a key (ESCAPE hides the keyboard; BACK would leave the screen)
  emu.py shot out.png           save a screenshot
  emu.py hold "Label" ms [dx dy]  press and hold an element, optionally sliding by dx,dy before release

Uses the device in ANDROID_SERIAL, or emulator-5554, and the app in APP_ID, or the Dev app.
"""
import os, re, subprocess, sys, time

SERIAL = os.environ.get("ANDROID_SERIAL", "emulator-5554")
PACKAGE = os.environ.get("APP_ID", "dev.simplevoicediary.dev")

def adb(*args, binary=False):
    out = subprocess.run(["adb", "-s", SERIAL, *args], capture_output=True)
    return out.stdout if binary else out.stdout.decode("utf-8", "replace")

def nodes():
    # The dump fails now and then while the screen is still settling; an empty result is retried.
    for _ in range(6):
        found = dump()
        if found:
            return found
        time.sleep(0.4)
    return []

def dump():
    adb("shell", "rm", "-f", "/sdcard/ui.xml")
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    xml = adb("shell", "cat", "/sdcard/ui.xml")
    found = []
    for m in re.finditer(r"<node [^>]*>", xml):
        tag = m.group(0)
        text = re.search(r' text="([^"]*)"', tag)
        desc = re.search(r' content-desc="([^"]*)"', tag)
        bounds = re.search(r' bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', tag)
        label = (text.group(1) if text else "") or (desc.group(1) if desc else "")
        if label and bounds:
            x1, y1, x2, y2 = map(int, bounds.groups())
            found.append((label.replace("&#10;", " ").replace("&amp;", "&").replace("&apos;", "'"), ((x1 + x2) // 2, (y1 + y2) // 2)))
    return found

def find(text):
    matches = [n for n in nodes() if text.lower() in n[0].lower()]
    exact = [n for n in matches if n[0].lower() == text.lower()]
    # A field and its label share a name; the field comes later in the tree and is the one to tap.
    return (exact or matches or [None])[-1]

def wait(text, seconds=20):
    deadline = time.time() + seconds
    while time.time() < deadline:
        if find(text):
            return True
        time.sleep(0.5)
    print(f'NOT FOUND after {seconds}s: "{text}". On screen: {[n[0] for n in nodes()][:25]}')
    return False

def main():
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == "launch":
        adb("shell", "am", "force-stop", PACKAGE)
        adb("shell", "monkey", "-p", PACKAGE, "-c", "android.intent.category.LAUNCHER", "1")
    elif cmd == "texts":
        for label, _ in nodes():
            print(label)
    elif cmd == "wait":
        sys.exit(0 if wait(args[0], float(args[1]) if len(args) > 1 else 20) else 1)
    elif cmd == "tap":
        node = find(args[0])
        if not node:
            print(f'NOT FOUND: "{args[0]}". On screen: {[n[0] for n in nodes()][:25]}'); sys.exit(1)
        adb("shell", "input", "tap", str(node[1][0]), str(node[1][1]))
    elif cmd == "type":
        adb("shell", "input", "text", args[0].replace(" ", "%s"))
    elif cmd == "key":
        adb("shell", "input", "keyevent", "KEYCODE_" + args[0])
    elif cmd == "shot":
        open(args[0], "wb").write(adb("exec-out", "screencap", "-p", binary=True))
    elif cmd == "hold":
        node = find(args[0])
        if not node:
            print(f'NOT FOUND: "{args[0]}"'); sys.exit(1)
        x, y = node[1]
        dx, dy = (int(args[2]), int(args[3])) if len(args) > 3 else (0, 0)
        adb("shell", "input", "swipe", str(x), str(y), str(x + dx), str(y + dy), args[1])
    else:
        print(__doc__); sys.exit(2)

if __name__ == "__main__":
    main()

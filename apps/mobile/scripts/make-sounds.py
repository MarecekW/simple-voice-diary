#!/usr/bin/env python3
"""Makes stand-ins for the deck's three sounds from nothing but arithmetic: no
recordings, no third-party material. The app ships sounds cut from a recording of a cassette
deck instead (its credit is beside them); this is the way back to sounds that are wholly the project's own,
should that recording ever have to go. It overwrites the shipped files.
Run from apps/mobile:  python3 scripts/make-sounds.py
To listen without touching the app's files:  python3 scripts/make-sounds.py --audition <folder>

What they are meant to be: a cassette deck's mechanism being worked by hand, as when the
door is opened or pushed shut. A recording of one cannot be shipped, so this is built to the
same plan, from what that kind of sound measures as:

  - almost all of it is noise, not tone: short bursts, a hundredth to a few hundredths of
    a second long, heard through the resonances of a plastic box (strongest around 250 Hz
    and 1.3 kHz, falling away above 3 kHz: duller and fuller than a click);
  - it is a small sequence: a faint click, the mechanism sliding, one main clunk that
    stands for a moment and then dies away, and a few small rattles after it.

  tone-entry  that sequence, half a second.
  tone-day    the clunk, the tape winding, and the sequence.
  key         one small click: a key of the deck going down.

Needs only Python's standard library and ffmpeg (to pack the result as AAC).
"""
import math
import random
import struct
import subprocess
import sys
import wave
from pathlib import Path

RATE = 48000
OUT = Path(__file__).resolve().parent.parent / "assets" / "sounds"
rng = random.Random(8)  # the same sounds every time
# Silence before the first key: a player that is slow to start must not cut into it.
LEAD = 0.08


# The box the noise is heard through: (Hz, sharpness, loudness).
BOX = [
    (80, 2.0, 0.5), (230, 3.0, 0.8), (340, 2.5, 0.7), (550, 2.0, 0.6), (720, 2.0, 0.7),
    (1350, 3.0, 1.5), (1700, 2.5, 0.8), (2300, 2.0, 0.8), (3200, 2.0, 0.6), (5500, 1.5, 0.3), (9000, 1.5, 0.2),
]
# One step of a gentle low-pass at about 5 kHz.
DULL = 1 - math.exp(-2 * math.pi * 5000 / 48000)
SMALL = [(250, 2.0, 0.5), (1300, 4.0, 1.0), (2200, 3.0, 0.9), (4500, 1.5, 0.3)]


def burst(buf, at, length, envelope, level, box):
    """Adds noise heard through `box`, `length` seconds of it, shaped by `envelope(t)`."""
    start = int(at * RATE)
    filters = []
    for hz, q, gain in box:
        w = 2 * math.pi * hz / RATE
        alpha = math.sin(w) / (2 * q)
        filters.append([alpha / (1 + alpha), -2 * math.cos(w) / (1 + alpha), (1 - alpha) / (1 + alpha), gain, 0.0, 0.0, 0.0, 0.0])
    dulled = 0.0
    for n in range(int(length * RATE)):
        if start + n >= len(buf):
            break
        x0 = rng.uniform(-1, 1)
        v = 0.0
        for f in filters:
            b0, a1, a2, gain, x1, x2, y1, y2 = f
            y0 = b0 * (x0 - x2) - a1 * y1 - a2 * y2
            f[4], f[5], f[6], f[7] = x0, x1, y0, y1
            v += gain * y0
        # The box is plastic: what is left of the brightness is dulled once more.
        dulled += DULL * (v - dulled)
        buf[start + n] += level * 2.2 * dulled * envelope(n / RATE)


def clunk(buf, at, level=1.0):
    """The main blow: a hard start, a moment of standing noise, then dying away."""
    burst(
        buf,
        at,
        0.13,
        lambda t: 0.55 * math.exp(-t / 0.004) + 0.45 * (1.0 if t < 0.03 else math.exp(-(t - 0.03) / 0.017)),
        level,
        BOX,
    )


def tap(buf, at, level, decay=0.006):
    """A small part touching: the click before, the rattles after."""
    burst(buf, at, decay * 6, lambda t: math.exp(-t / decay), level, SMALL)


def slide(buf, at, level=0.16):
    """The mechanism moving, just before it lands."""
    burst(buf, at, 0.045, lambda t: min(1.0, t / 0.004) * (1.0 if t < 0.03 else math.exp(-(t - 0.03) / 0.005)), level, SMALL)


def mechanism(buf, at):
    """The whole sequence: click, slide, clunk, rattles."""
    tap(buf, at, 0.12)
    slide(buf, at + 0.115)
    clunk(buf, at + 0.150)
    for after, level in [(0.235, 0.10), (0.262, 0.11), (0.292, 0.08), (0.335, 0.09), (0.450, 0.07)]:
        tap(buf, at + after, level)


def wind(buf, start, end, level=0.22):
    """Tape winding: noise heard through a narrow, moving resonance, with the reels' flutter."""
    x1 = x2 = y1 = y2 = 0.0
    first, last = int(start * RATE), int(end * RATE)
    for n in range(first, last):
        t = (n - first) / RATE
        whole = (last - first) / RATE
        # The reels speed up, run, and slow down.
        centre = 520 + 380 * math.sin(math.pi * min(1.0, t / whole)) ** 0.7
        w = 2 * math.pi * centre / RATE
        alpha = math.sin(w) / (2 * 4.0)
        b0, b2, a0, a1, a2 = alpha, -alpha, 1 + alpha, -2 * math.cos(w), 1 - alpha
        x0 = rng.uniform(-1, 1)
        y0 = (b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2) / a0
        x2, x1, y2, y1 = x1, x0, y1, y0
        envelope = min(1.0, t / 0.08, (whole - t) / 0.12)
        flutter = 1 + 0.3 * math.sin(2 * math.pi * 31 * t)
        buf[n] += level * 6 * y0 * envelope * flutter


def write(name, buf, folder, keep_wav=False, padded=True):
    peak = max(abs(v) for v in buf)
    scale = 10 ** (-3 / 20) / peak  # peaks at -3 dBFS
    wav = folder / f"{name}.wav"
    with wave.open(str(wav), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes(b"".join(struct.pack("<h", int(v * scale * 32767)) for v in buf))
    if keep_wav:
        return
    subprocess.run(
        # Padded with silence to 6 s: the player times the pause between entries by how far
        # the sound has played, so a step longer than the sound still ends on time.
        ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), *(["-af", "apad=whole_dur=6"] if padded else []), "-ac", "1", "-c:a", "aac", "-b:a", "96k", str(folder / f"{name}.m4a")],
        check=True,
    )
    wav.unlink()


def entry_sound():
    buf = [0.0] * int((LEAD + 0.56) * RATE)
    mechanism(buf, LEAD)
    return buf


def day_sound():
    buf = [0.0] * int((LEAD + 1.50) * RATE)
    clunk(buf, LEAD, 0.8)
    wind(buf, LEAD + 0.10, LEAD + 0.85)
    mechanism(buf, LEAD + 0.93)
    return buf


def key_sound():
    lead = 0.02  # heard as the key goes down
    buf = [0.0] * int((lead + 0.08) * RATE)
    tap(buf, lead, 0.5)
    return buf


if len(sys.argv) == 3 and sys.argv[1] == "--audition":
    write("entry", entry_sound(), Path(sys.argv[2]), keep_wav=True)
    write("day", day_sound(), Path(sys.argv[2]), keep_wav=True)
    write("key", key_sound(), Path(sys.argv[2]), keep_wav=True)
else:
    write("tone-entry", entry_sound(), OUT)
    write("tone-day", day_sound(), OUT)
    write("key", key_sound(), OUT, padded=False)

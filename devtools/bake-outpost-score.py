"""Render the original 16-bar field score. Requires NumPy, SciPy and FFmpeg."""
from pathlib import Path
import subprocess

import numpy as np
from scipy.signal import butter, sosfilt

RATE = 32000
BEAT = 60 / 100
BARS = 16
FRAMES = round(BARS * 4 * BEAT * RATE)
TAU = 2 * np.pi
rng = np.random.default_rng(105)
mix = np.zeros((FRAMES, 2))


def clock(seconds):
    return np.arange(round(seconds * RATE)) / RATE


def hz(midi):
    return 440 * 2 ** ((midi - 69) / 12)


def put(beat, signal, pan=0):
    """Lay releases and room tails across the bar-16 / bar-1 downbeat."""
    start = round(beat * BEAT * RATE) % FRAMES
    stereo = signal[:, None] * np.sqrt([(1 - pan) / 2, (1 + pan) / 2])
    count = min(FRAMES - start, len(signal))
    mix[start:start + count] += stereo[:count]
    mix[:len(signal) - count] += stereo[count:]


def envelope(t, attack, release):
    return np.minimum(1, t / attack) * np.minimum(1, (t[-1] - t) / release)


def bass(beat, note, length, accent):
    t = clock(length * BEAT + .10)
    p = TAU * hz(note) * t
    voice = np.sin(p) + .43 * np.sin(2 * p) + .23 * np.sin(3 * p) * np.exp(-3 * t)
    put(beat, accent * .30 * voice * envelope(t, .014, .105) * np.exp(-1.6 * t))


def mallet(beat, note, accent, pan):
    t = clock(1.65)
    p = TAU * hz(note) * t
    body = np.sin(p + 1.8 * np.exp(-13 * t) * np.sin(2.01 * p)) * np.exp(-3.9 * t)
    tine = .38 * np.sin(3.99 * p) * np.exp(-9 * t) + .18 * np.sin(1.003 * p) * np.exp(-2.8 * t)
    voice = .28 * accent * (body + tine) * envelope(t, .007, .12)
    put(beat, voice, pan)
    put(beat + .75, voice * .19, -.65 * np.sign(pan))
    put(beat + 1.5, voice * .075, pan)


def pad(beat, notes):
    t = clock(4 * BEAT + .52)
    env = envelope(t, .40, .52)
    for i, note in enumerate(notes):
        p = TAU * hz(note) * t
        for side in [-1, 1]:
            q = p * (1 + side * .0019) + .13 * np.sin(TAU * .83 * t + i)
            voice = np.sin(q) + .29 * np.sin(2 * q) + .13 * np.sin(3 * q)
            put(beat, .064 * voice * env, side * .64)


def drum(beat, kind, strength):
    duration = {"kick": .42, "rim": .23, "hat": .12, "open": .27}[kind]
    t = clock(duration)
    if kind == "kick":
        # An attack audible on a phone over a falling low drum fundamental.
        p = TAU * (49 * t + 91 * .042 * (1 - np.exp(-t / .042)))
        voice = .60 * (np.sin(p) + .24 * np.sin(2 * p)) * np.exp(-10 * t)
        pan = 0
    else:
        band = (980, 6800) if kind == "rim" else (5100, 11000)
        noise = sosfilt(butter(2, band, btype="bandpass", fs=RATE, output="sos"), rng.normal(size=len(t)))
        if kind == "rim":
            voice = .21 * noise * np.exp(-20 * t) + .24 * np.sin(TAU * 179 * t) * np.exp(-30 * t)
            pan = -.16
        else:
            voice = .14 * noise * np.exp((-23 if kind == "open" else -48) * t)
            pan = .32
    put(beat, strength * voice * envelope(t, .003, .035), pan)


# D minor, B-flat, G minor and A sus lead back through the first D minor.
harmony = [
    (38, [53, 57, 60, 64]), (38, [53, 57, 60, 64]),
    (34, [53, 57, 62, 65]), (34, [53, 57, 60, 65]),
    (31, [53, 58, 62, 69]), (31, [53, 58, 62, 65]),
    (33, [52, 57, 62, 67]), (33, [52, 55, 61, 64]),
]
phrases = [
    [(0, 69), (.75, 72), (1.5, 74), (3, 65)],
    [(.5, 67), (1.5, 69), (2.75, 64)],
    [(0, 65), (1.25, 69), (2, 72), (3.5, 69)],
    [(.5, 67), (1.75, 65), (3, 62)],
    [(0, 67), (.75, 70), (2, 74), (3, 72)],
    [(.5, 70), (1.5, 69), (3.25, 65)],
    [(0, 64), (1.5, 69), (2.25, 67), (3, 62)],
    [(.75, 64), (1.75, 67), (3.5, 68)],
]
for bar in range(BARS):
    down = bar * 4
    root, chord = harmony[bar % 8]
    pad(down - .18, chord)
    for at, interval, length, accent in [(0, 0, .78, 1), (1.5, 7, .36, .73), (2, 0, .72, .90), (3.25, 12, .44, .65)]:
        bass(down + at, root + interval, length, accent)
    for j, (at, note) in enumerate(phrases[bar % 8]):
        variation = 12 if bar >= 8 and j == 2 and bar % 2 == 0 else 0
        mallet(down + at, note + variation, .82 if j % 2 else 1, -.32 if j % 2 else .22)
    drum(down, "kick", 1)
    drum(down + (2.5 if bar % 4 == 2 else 2), "kick", .81)
    for at in [1.015, 3.015]:
        drum(down + at, "rim", .84)
    for eighth in range(8):
        drum(down + eighth / 2 + (.025 if eighth % 2 else 0),
             "open" if eighth == 7 and bar % 2 else "hat", .46 if eighth % 2 else .68)
    if bar % 4 == 3:
        drum(down + 3.75, "rim", .33)
    if bar >= 8:
        mallet(down + 2.75, chord[-1] + 12, .28, -.55)

# Circular early reflections preserve the room sound through the splice.
room = mix.copy()
for seconds, gain in [(.047, .09), (.083, .06), (.137, .035)]:
    mix += gain * np.roll(room[:, ::-1], round(seconds * RATE), axis=0)
mix = np.tanh(1.3 * mix)
pcm = np.rint(mix * (29490 / np.max(np.abs(mix)))).astype("<i2")
output = Path(__file__).resolve().parents[1] / "assets/audio/outpost-patrol.flac"
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "2",
                "-i", "pipe:0", "-compression_level", "8", str(output)], input=pcm.tobytes(), check=True)

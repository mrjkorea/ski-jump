#!/usr/bin/env python3
"""Bake the polar bear voice: a walking growl and a short angry roar.

Both are synthesised here from a rough glottal source, bear-sized formants and breath
noise, then written to mono 64 kbps mp3. No TTS, no speech, no network, no paid model.
Run: python3 scripts/make-bear-voice.py
"""
import math
import os
import subprocess
import sys

import numpy as np

SR = 44100
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "audio")


def biquad(x, kind, f0, q):
    """RBJ biquad, one sample at a time (no scipy on this machine)."""
    w = 2.0 * math.pi * f0 / SR
    alpha = math.sin(w) / (2.0 * q)
    cw = math.cos(w)
    if kind == "bp":
        b0, b1, b2 = alpha, 0.0, -alpha
    elif kind == "lp":
        b0, b1, b2 = (1 - cw) / 2, 1 - cw, (1 - cw) / 2
    else:  # high pass
        b0, b1, b2 = (1 + cw) / 2, -(1 + cw), (1 + cw) / 2
    a0, a1, a2 = 1 + alpha, -2 * cw, 1 - alpha
    b0, b1, b2, a1, a2 = b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0
    y = np.empty_like(x)
    x1 = x2 = y1 = y2 = 0.0
    for i in range(x.size):
        xi = x[i]
        yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1 = x1, xi
        y2, y1 = y1, yi
        y[i] = yi
    return y


def smooth_noise(n, rate=6.0, seed=0):
    """Slow wandering control signal in -1..1 (jitter for pitch and loudness)."""
    rng = np.random.default_rng(seed)
    k = max(4, int(n / SR * rate))
    ctrl = rng.standard_normal(k)
    w = min(4, k)
    ctrl = np.convolve(ctrl, np.ones(w) / w, mode="full")[:k]
    return np.interp(np.linspace(0, k - 1, n), np.arange(k), ctrl) / (np.abs(ctrl).max() + 1e-9)


def env_adsr(n, attack, decay_to, hold, release, seed=0):
    a = int(attack * SR)
    r = int(release * SR)
    body = max(1, n - a - r)
    e = np.ones(n)
    e[:a] = np.linspace(0, 1, a) ** 1.4
    swell = 1.0 + 0.10 * smooth_noise(n, 3.0, seed)
    e[a:a + body] = (1.0 + (decay_to - 1.0) * np.linspace(0, 1, body)) * swell[a:a + body]
    e[a + body:] = np.linspace(e[a + body - 1], 0.0, r) ** 1.2
    return e


def voice(dur, f0_start, f0_mid, f0_end, seed, rasp=0.55, breath=0.35, sub=0.35):
    n = int(dur * SR)
    t = np.arange(n) / SR
    ctrl = smooth_noise(n, 7.0, seed)
    ctrl2 = smooth_noise(n, 2.2, seed + 1)
    # pitch: swell to a peak around 55% of the sound, with growl wobble
    prog = t / dur
    f0 = np.interp(prog, [0, 0.25, 0.55, 1.0], [f0_start, f0_mid, f0_mid * 1.08, f0_end])
    f0 = f0 * (1.0 + 0.05 * ctrl + 0.03 * np.sin(2 * math.pi * 5.5 * t))
    phase = 2 * math.pi * np.cumsum(f0) / SR
    # glottal-ish source: filtered saw with a soft edge (raspier than a clean saw)
    saw = 2.0 * ((phase / (2 * math.pi)) % 1.0) - 1.0
    src = np.tanh(saw * (1.6 + rasp)) * 0.55
    # bear formants: low F1 with a broad F2/F3 gives the chesty "rrr"
    v = (biquad(src, "bp", 330, 4.2) * 0.85 +
         biquad(src, "bp", 620, 4.8) * 0.95 +
         biquad(src, "bp", 1100, 5.6) * 0.55 +
         biquad(src, "bp", 1800, 6.5) * 0.28 +
         biquad(src, "bp", 2600, 7.5) * 0.14)
    v = v + src * 0.16
    # breath / rasp: band-limited noise riding on top of the voice
    rng = np.random.default_rng(seed + 7)
    nz = rng.standard_normal(n)
    rasp_n = biquad(nz, "bp", 780, 1.1) * 1.0 + biquad(nz, "bp", 2100, 1.6) * 0.45
    v = v + rasp_n * breath * 0.8
    # sub-bass chest weight (kept light: phone speakers lose anything under 150 Hz)
    v = v + np.sin(phase * 0.5) * sub * 0.20
    # rough amplitude rattle: what makes a growl read as a growl
    rattle = 0.78 + 0.22 * np.clip(np.sin(2 * math.pi * (11 + 5 * ctrl2) * t), -1, 1)
    rattle *= 0.9 + 0.1 * ctrl2
    v = v * rattle
    # saturation for grit, then tame the top end so it never hisses
    v = np.tanh(v * 1.5)
    v = biquad(v, "lp", 6000, 0.7)
    v = biquad(v, "hp", 75, 0.7)
    return v


def norm(x, peak=0.92):
    x = x - x.mean()
    m = np.abs(x).max()
    return x * (peak / m) if m > 1e-9 else x


def write(name, x):
    os.makedirs(OUT, exist_ok=True)
    x = norm(x)
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2")
    wav = os.path.join(OUT, name + ".wav")
    with open(wav, "wb") as f:
        f.write(b"RIFF")
        f.write((36 + pcm.nbytes).to_bytes(4, "little"))
        f.write(b"WAVEfmt ")
        f.write((16).to_bytes(4, "little"))
        f.write((1).to_bytes(2, "little"))
        f.write((1).to_bytes(2, "little"))
        f.write(SR.to_bytes(4, "little"))
        f.write((SR * 2).to_bytes(4, "little"))
        f.write((2).to_bytes(2, "little"))
        f.write((16).to_bytes(2, "little"))
        f.write(b"data")
        f.write(pcm.nbytes.to_bytes(4, "little"))
        f.write(pcm.tobytes())
    mp3 = os.path.join(OUT, name + ".mp3")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-ac", "1", "-ar", "44100",
                    "-b:a", "64k", mp3], check=True)
    os.remove(wav)
    print(f"{name}.mp3 {os.path.getsize(mp3)} bytes {len(x) / SR:.2f}s")


def main():
    # walking growl: long, low, swells in the middle, breathy — opens with a frosty exhale
    dur = 2.25
    g = voice(dur, 62, 82, 56, seed=11, rasp=0.60, breath=0.42, sub=0.35)
    g *= env_adsr(g.size, 0.14, 0.95, 0.2, 0.55, seed=3)
    n = g.size
    rng = np.random.default_rng(31)
    huff = biquad(rng.standard_normal(n), "bp", 520, 0.9) * 1.0 + biquad(rng.standard_normal(n), "bp", 1500, 1.2) * 0.4
    huff_env = np.exp(-np.linspace(0, 1, n) * 5.0) * np.clip(np.linspace(0, 3, n), 0, 1) * 0.30
    g = g + huff * huff_env
    write("bear-growl", g)

    # angry roar on contact: short, loud, higher pitch, more grit
    dur = 1.25
    r = voice(dur, 88, 138, 74, seed=23, rasp=0.9, breath=0.6, sub=0.3)
    r *= env_adsr(r.size, 0.03, 0.82, 0.1, 0.32, seed=5)
    write("bear-roar", r)


if __name__ == "__main__":
    sys.exit(main())

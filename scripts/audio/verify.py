#!/usr/bin/env python3
"""Checks every manifest entry: python3 -I scripts/audio/verify.py"""
import json, os, shutil, subprocess, sys
import numpy as np
SR = 44100; FF = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
M = json.load(open(ROOT + "/src/game/audio/manifest.json")); bad = []; total = 0
def dec(p):
    n = 2 if "ambience-room" in p else 1
    r = subprocess.run([FF, "-v", "error", "-i", p, "-ac", str(n), "-ar", str(SR), "-f", "f32le", "-"], capture_output=True)
    return np.frombuffer(r.stdout, "<f4").astype(float).reshape(-1, n), r.returncode or bool(r.stderr)
def f0(x, guess):
    X = np.abs(np.fft.rfft(x * np.hanning(len(x)), 4 * len(x))) ** 2; r = np.fft.irfft(X); a, b = int(SR / guess / 1.15), int(SR / guess * 1.15) + 1
    k = a + int(r[a:b].argmax()); return SR / k, r[k] / r[0]
for n, s in M["sounds"].items():
    p = ROOT + "/public/" + s["file"]; e = []
    if not os.path.exists(p): bad.append(n); print(n, "MISSING"); continue
    total += os.path.getsize(p); x, err = dec(p)
    if err or not len(x): e.append("DECODE")
    pk = 20 * np.log10(np.abs(x).max() + 1e-12); info = f"{len(x)/SR:6.2f}s peak {pk:5.1f} rms {20*np.log10(np.sqrt((x**2).mean())):5.1f}"
    if pk > -1: e.append("PEAK")
    for i in [s["source"], *s.get("extraSources", [])]:
        if not (M["sources"].get(i, {}).get("license") and M["sources"][i].get("licenseUrl")): e.append("NO LICENCE")
    if s["loop"]:
        d = np.abs(np.diff(x[:, 0])); j = abs(x[0, 0] - x[-1, 0]); k = 441
        y = np.concatenate([x[-SR // 2:, 0], x[:SR // 2, 0]]); hp = np.abs(np.diff(y, 3)); m = len(hp) // 2; w = hp[m - 30:m + 30].max()
        lv = lambda z: 20 * np.log10(np.sqrt((z ** 2).mean()) + 1e-12)
        blocks = [lv(x[i:i + SR // 10, 0]) for i in range(0, len(x) - SR // 10, SR // 10)]
        info += f" | wrap jump {j:.4f} vs p95 {np.percentile(d,95):.4f} max {d.max():.4f}; 3rd-diff at wrap {w:.4f} vs p99 {np.percentile(hp,99):.4f}; 100ms level spread {np.ptp(blocks):.1f} dB"
        if j > d.max() or w > 1.5 * hp[:m-100].max(): e.append("CLICK?")
    else:
        lead = np.argmax(np.abs(x[:, 0]) > np.abs(x).max() * .02) / SR * 1000; info += f" | lead {lead:.1f} ms, tail {20*np.log10(np.abs(x[-200:]).max()+1e-9):.0f} dB"
        if lead > 5: e.append("LEAD")
    if "baseHz" in s:
        f, c = f0(x[:, 0], s["baseHz"]); info += f" | f0 {f:.1f} (manifest {s['baseHz']}) periodicity {c:.2f}"
        if abs(f / s["baseHz"] - 1) > .02: e.append("PITCH")
    print(f"{n:20s}", info, " ".join(e)); bad += [n] if e else []
b = [M["sounds"][k]["baseHz"] for k in ("engine-idle", "engine-low", "engine-mid", "engine-high")]
if b != sorted(b): bad.append("engine order")
extra = set(os.listdir(ROOT + "/public/audio")) - {s["file"].split("/")[1] for s in M["sounds"].values()}
print(len(M["sounds"]), "sounds,", round(total / 1e6, 2), "MB; unlisted files:", extra or "none"); print("PROBLEMS:", bad or "none"); sys.exit(bool(bad))

#!/usr/bin/env python3
"""Pocket Rush audio: fetch licensed recordings, check licences, edit, encode, write the manifest.

  python3 -I scripts/audio/build.py <workdir> [name ...]

Needs curl, bsdtar, ffmpeg, numpy. Nothing is synthesised: every sample comes from a
recording listed in SRC. Edits are cut, EQ, resample, fade, layer, crossfade and level only.
Names after <workdir> rebuild only those sounds (the manifest always covers all of them).
"""
import concurrent.futures as cf, json, os, re, shutil, subprocess, sys, urllib.parse
import numpy as np

SR = 44100
FF = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public", "audio")
MAN = os.path.join(ROOT, "src", "game", "audio", "manifest.json")
WORK = os.path.abspath(sys.argv[1])
ONLY = set(sys.argv[2:])
CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"

# ---------------------------------------------------------------- sources
SRC = {}

def bsb(num, title, slug=None):
    SRC["bsb-" + num] = dict(
        title=f"{title} (BigSoundBank no. {int(num)})", author="Joseph SARDIN - BigSoundBank.com",
        url=f"https://bigsoundbank.com/s{num}.html",
        downloadUrl=f"https://bigsoundbank.com/UPLOAD/bwf-en/{num}.wav",
        license="CC0-1.0", licenseUrl=CC0,
        attribution=f'"{title}" by Joseph SARDIN, BigSoundBank.com (CC0; credit optional)',
        provenance="Sound's own page states 'License CC0 (public domain)' and that the author intentionally "
                   "releases it under CC0; the build re-checks that text. Recorded by the site's author.",
        check=(f"https://bigsoundbank.com/s{num}.html", "under the CC0 license"), path=f"bsb/{num}.wav")

def usc(key, cat, name, title):
    SRC["usc-" + key] = dict(
        title=title, author="Sunset Editorial / USC Cinema, digitised by Craig Smith (USC)",
        url=f"https://archive.org/details/SSE_Library_{cat}",
        downloadUrl=f"https://archive.org/download/SSE_Library_{cat}/" + urllib.parse.quote(name),
        license="CC0-1.0", licenseUrl=CC0,
        attribution=f'"{title}", Sunset Editorial collection, USC Hugh M. Hefner Moving Image Archive / Craig Smith (CC0; credit optional)',
        provenance="archive.org item metadata (usc-sound-effect-archive) and its parent item "
                   "sound-effect-libraries-red-gold-sunset-editorial both carry CC0 1.0; the parent describes the donation "
                   "to USC Cinema and Craig Smith's transfer from 35mm mag. The build re-checks the item's licence field.",
        check=(f"https://archive.org/metadata/SSE_Library_{cat}/metadata", "publicdomain/zero/1.0"),
        path=f"usc/{key}.wav")

def oga(key, slug, title, author, fname, note):
    SRC["oga-" + key] = dict(
        title=title, author=author, url=f"https://opengameart.org/content/{slug}",
        downloadUrl=f"https://opengameart.org/sites/default/files/{fname}",
        license="CC0-1.0", licenseUrl=CC0, attribution=f'"{title}" by {author}, OpenGameArt.org (CC0; credit optional)',
        provenance="Asset page licence field reads CC0 only (re-checked by the build). " + note,
        check=(f"https://opengameart.org/content/{slug}", "CC0"), path=f"oga/{key}/{fname}", archive=True)

for n, t in {
    "0281": "Motorcycle", "2371": "Screeching Tires #4", "2370": "Screeching Tires #3", "2369": "Screeching Tires #2",
    "2437": "Electric transformer", "2387": "Apartment Closed Window", "1157": "Fridge", "0801": "Plastic suitcase", "2895": "Plastic cover",
    "2896": "Plastic cover", "1825": "Balloon against wall", "1839": "Jumping on Grass", "1841": "Jumping on wooden pontoon",
    "1836": "Jumping on Concrete", "1824": "Ratchet tensioner", "1689": "Triangle", "1335": "Cheers, Champagne Flute",
    "1333": "Cheers, big red wine glass", "0316": "Rapid rattle", "1631": "Microwave Bell", "0495": "Steps in the Mud",
    "1801": "Whoosh (metal tube)", "0379": "Aluminum lid 20 cm", "0648": "Champagne cork", "1045": "Ball Rebounds",
    "1754": "Electric hand mixer", "1795": "Whoosh (long rope)", "1798": "Whoosh (large bamboo stick)",
    "1796": "Whoosh (long rope)", "2086": 'Chimes "Dream"', "1588": "Gavel, 1 blow", "2531": "Counter Bell",
    "0275": "Bell Bike", "1926": "Boxing bell", "0613": "Pen click", "0321": "Switch", "2191": "Thermostat",
    "1194": "Teaspoon, placed on a plate", "1190": "Small plate, set on table", "2886": "Clink of glass, Toast",
    "1155": "Hot water in mug", "1351": "Whistling kettle", "0652": "Faucet",
}.items():
    bsb(n, t)

usc("dirtbike", "VEHICLES", "MOTORCYCLE/VEHMoto_2 Stroke dirt bike; small motorcycle_CS_USC.wav", "2 Stroke dirt bike; small motorcycle")
usc("yamaha", "VEHICLES", "MOTORCYCLE/VEHMoto_Yamaha in and stop_CS_USC.wav", "Yamaha in and stop")
usc("dirtskid", "VEHICLES", "SKID/VEHSkid_Car skid on dirt; no engine_CS_USC.wav", "Car skid on dirt; no engine")
usc("backfire", "MOTORS", "COMBUSTION/MOTRComb-BACKFIRE_Car backfires; reverberant_CS_USC.wav", "Car backfires; reverberant")
usc("bowling", "SPORTS", "INDOOR/SPRTIndor_Bowling Ball_CS_USC.wav", "Bowling Ball")
usc("cart", "OBJECTS", "WHEELED/OBJWhled_Cart rolling in hallway; 2 takes_CS_USC.wav", "Cart rolling in hallway; 2 takes")
usc("sideswipe", "DESTRUCTION", "CRASH & DEBRIS/DESTRCrsh_Various side swipes and metallic crashes;_CS_USC.wav", "Various side swipes and metallic crashes")
usc("flamethrower", "FIRE", "BURST/FIREBrst_Flame thrower_CS_USC.wav", "Flame thrower")
usc("torch", "AIR", "HISS/AIRHiss_Acetylene torch; light; then steady hiss_CS_USC.wav", "Acetylene torch; light; then steady hiss")
usc("flare", "FIRE", "WHOOSH/FIREWhsh_Flare whoosh_CS_USC.wav", "Flare whoosh")
usc("launch", "SWOOSHES", "WHOOSH/WHSH-FIREWORKS_Fireworks launching swooshes_CS_USC.wav", "Fireworks launching swooshes")
oga("woodmetal", "100-cc0-metal-and-wood-sfx", "100 CC0 metal and wood SFX", "rubberduck", "100-CC0-wood-metal-SFX.zip",
    "Author presents the pack as his own; no third-party origin is named.")
oga("sfx1", "100-cc0-sfx", "100 CC0 SFX", "rubberduck", "100-CC0-SFX_0.zip",
    "Author states the sounds were recorded with an android device.")
oga("pans", "33-metal-clang-sounds-cast-iron-pans", "33 metal clang sounds from cast iron pans", "bart", "cast_iron_clangs.7z",
    "Author's own recordings of cast iron pots.")

SRC["wws-tomos-d9"] = dict(
    title="WWS MotorcycleTOMOSD-9 (Tomos D9 50 cc racing motorcycle, Technical Museum of Slovenia)",
    author="Work With Sounds / Technical Museum of Slovenia (recordist: Boštjan Troha)",
    url="https://commons.wikimedia.org/wiki/File:WWS_MotorcycleTOMOSD-9.ogg",
    downloadUrl="https://upload.wikimedia.org/wikipedia/commons/e/eb/WWS_MotorcycleTOMOSD-9.ogg",
    license="CC-BY-4.0", licenseUrl="https://creativecommons.org/licenses/by/4.0/",
    attribution='"WWS MotorcycleTOMOSD-9" by Work With Sounds / Technical Museum of Slovenia, via Wikimedia Commons, '
                'licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); cut, pitch-flattened and looped',
    provenance="Wikimedia Commons file page states CC BY 4.0 with a VRT permission ticket (2014082510012677) covering the "
               "Work With Sounds museum project's own field recordings. The build re-checks the licence tag.",
    check=("https://commons.wikimedia.org/w/index.php?title=File:WWS_MotorcycleTOMOSD-9.ogg&action=raw", "CC-BY 4.0"), path="wws/d9.ogg")

def curl(url, out=None):
    a = ["curl", "-sfL", "--retry", "2", "-m", "110", "-A", "Mozilla/5.0 audio-fetch/1.0", url]
    r = subprocess.run(a + (["-o", out] if out else []), capture_output=True)
    if r.returncode: raise RuntimeError(f"curl {r.returncode}: {url}")
    return r.stdout.decode("utf8", "replace")

def fetch(sid):
    s = SRC[sid]; p = os.path.join(WORK, s["path"]); ok = p + ".licence-ok"
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if not os.path.exists(ok):
        if s["check"][1] not in curl(s["check"][0]): raise RuntimeError("licence text not found: " + s["url"])
        open(ok, "w").close()
    if not os.path.exists(p):
        curl(s["downloadUrl"], p)
        if s.get("archive"):
            d = os.path.join(os.path.dirname(p), "x"); os.makedirs(d, exist_ok=True)
            subprocess.run(["bsdtar", "-xf", p, "-C", d], check=True)

def path(ref):
    sid, _, member = ref.partition("|"); p = os.path.join(WORK, SRC[sid]["path"])
    if member:
        for r, _, fs in os.walk(os.path.join(os.path.dirname(p), "x")):
            if member in fs: return os.path.join(r, member)
        raise FileNotFoundError(ref)
    return p

# ---------------------------------------------------------------- dsp (editing only)
def load(ref, t0=0.0, dur=None, af=None, ch=1, rate=1.0):
    a = [FF, "-v", "error", "-i", path(ref)]
    f = [f"atrim=start={t0}" + (f":duration={dur}" if dur else "")] + ([af] if af else [])
    if rate != 1.0: f += [f"aresample=96000,asetrate={int(96000*rate)}"]
    a += ["-af", ",".join(f), "-ac", str(ch), "-ar", str(SR), "-f", "f32le", "-"]
    x = np.frombuffer(subprocess.run(a, capture_output=True, check=True).stdout, "<f4").astype(float)
    return x if ch == 1 else x.reshape(-1, ch)

def rms(x): return float(np.sqrt(np.mean(np.square(x))))
def db(v): return 10 ** (v / 20)

def loud(x):
    """RMS with an approximate K-weighting (perceived loudness)."""
    m = x if x.ndim == 1 else x.mean(1); f = np.fft.rfftfreq(len(m), 1 / SR); u = (f / 1500) ** 2
    return rms(np.fft.irfft(np.fft.rfft(m) * (f**2 / (f**2 + 38**2)) * (1 + .58 * u / (1 + u)), len(m)))

def loop_noise(x, n, xf):
    """Loop n samples of steady broadband sound; equal-power crossfade of the wrap."""
    k = int(xf * SR); n = min(n, len(x) - k); y = x[:n].copy(); w = np.linspace(0, np.pi / 2, k)
    if x.ndim > 1: w = w[:, None]
    y[:k] = x[:k] * np.sin(w) + x[n:n + k] * np.cos(w)      # y[0] continues y[n-1]
    return y

def loop_tonal(x, n, xf):
    """As above but the loop length is nudged for the best phase match and the fade is linear."""
    k = int(xf * SR); lo, hi = int(n * .92), min(int(n * 1.02), len(x) - k); a = x[:k]
    best = max(range(lo, hi), key=lambda m: float(np.dot(a, x[m:m + k])) / (np.linalg.norm(x[m:m + k]) + 1e-9))
    y = x[:best].copy(); w = np.linspace(0, 1, k); y[:k] = x[:k] * w + x[best:best + k] * (1 - w)
    return y

def flatten(x, win=.12, amt=1.0):
    """Even out slow level changes."""
    k = int(win * SR) | 1; p = np.pad(x * x, k // 2, mode="reflect"); e = np.sqrt(np.convolve(p, np.hanning(k) / np.hanning(k).sum(), "valid"))
    return x * (np.median(e) / np.maximum(e, np.median(e) * .15)) ** amt

def track(x, lo, hi):
    """Viterbi-smoothed autocorrelation pitch, one value per 5 ms."""
    h = int(.005 * SR); W = int(max(.05, 3.2 / lo) * SR); a, b = int(SR / hi), int(SR / lo) + 1
    P = np.pad(x, W // 2, mode="reflect"); R = []
    for i in range(0, len(x), h):
        s = P[i:i + W] * np.hanning(W); X = np.abs(np.fft.rfft(s, 2 * W)) ** 2; r = np.fft.irfft(X); r /= r[0] + 1e-12
        R.append(r[a:b])
    R = np.array(R); L = np.arange(a, b); lg = np.log(L); C = 10 * np.abs(lg[:, None] - lg[None, :])
    S = R[0].copy(); B = []
    for r in R[1:]:
        q = S[None, :] - C; j = q.argmax(1); B.append(j); S = q[np.arange(len(L)), j] + r
    k = int(S.argmax()); o = [k]
    for j in reversed(B): k = int(j[k]); o.append(k)
    f = SR / L[np.array(o[::-1])]; g = np.hanning(9); g /= g.sum()
    conf = float(np.mean(R[np.arange(len(R)), np.array(o[::-1])]))
    return np.convolve(np.pad(f, 4, mode="edge"), g, "valid"), conf

def steady(x, lo, hi, P):
    """Resample along the pitch track so that every engine cycle lasts P samples."""
    f, conf = track(x, lo, hi); t = np.arange(len(x)); fi = np.interp(t, np.arange(len(f)) * int(.005 * SR), f)
    ph = np.concatenate([[0], np.cumsum(fi / SR)])[:-1]              # cycles
    n = int(ph[-1] * P); src = np.interp(np.arange(n) / P, ph, t); i = np.clip(src.astype(int), 1, len(x) - 3); u = src - i
    a, b, c, d = x[i - 1], x[i], x[i + 1], x[i + 2]                 # cubic interpolation
    return b + .5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a))), f, conf

def engine_loop(ref, segs, lo, hi, base, cycles, chunk=16, fade=4, seed=1, af=None):
    """Pitch-steady loop from one recording: flatten pitch of each segment, then butt cycle-aligned
    chunks (in varying order, so that the loop does not stutter) with short crossfades, circularly."""
    P = round(SR / base); pool = []
    for t0, t1 in segs:
        y, f, c = steady(load(ref, t0, t1 - t0, af), lo, hi, P)
        print(f"    seg {t0}-{t1}: {f.min():.0f}-{f.max():.0f} Hz med {np.median(f):.0f} conf {c:.2f}")
        y = flatten(y); pool.append(y / rms(y))
    m = len(pool[0]) // P; tpl = pool[0][:m * P].reshape(m, P).mean(0)
    rng = np.random.default_rng(seed); L = (chunk + fade) * P; cand = []
    for s, y in enumerate(pool):
        for st in range(0, len(y) - L - P, max(P, (chunk // 4) * P)):
            fold = y[st:st + L].reshape(-1, P).mean(0)              # align chunk to common cycle phase
            cc = np.fft.irfft(np.fft.rfft(fold) * np.conj(np.fft.rfft(tpl)), P); o = int(cc.argmax())
            if st + o + L <= len(y): cand.append(y[st + o:st + o + L])
    assert cand, "segment too short"
    k = max(2, round(cycles / chunk)); N = k * chunk * P; out = np.zeros(N); w = np.linspace(0, 1, fade * P)
    env = np.ones(L); env[:fade * P] = w; env[-fade * P:] = 1 - w; last = -1
    for j in range(k):
        o = [c for c in range(len(cand)) if len(cand) < 3 or (c != last and abs(c - last) != 1)] or range(len(cand))
        last = int(rng.choice(list(o))); idx = (j * chunk * P + np.arange(L)) % N; np.add.at(out, idx, cand[last] * env)
    return out, SR / P

def oneshot(x, fade):
    """Trim to the first audible sample and fade the end."""
    a = np.abs(x); i = int(np.argmax(a > a.max() * .02)); x = x[max(0, i - 40):].copy()
    k = min(int(fade * SR), len(x)); x[-k:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    x[:20] *= np.linspace(0, 1, 20)
    return x

# ---------------------------------------------------------------- recipes
# loops: name -> (function returning samples[, baseHz], rms dBFS, gainDb, source ids, edits)
D, Y, T = "usc-dirtbike", "usc-yamaha", "wws-tomos-d9"
def mix(a, b, g): n = min(len(a), len(b)); return a[:n] / rms(a[:n]) + db(g) * b[:n] / rms(b[:n])

LOOPS = {
 "engine-idle": (lambda: engine_loop(Y, [(21.5, 24.3)], 34, 50, 41.0, 96, chunk=24, fade=3), -20, -6, [Y], "Close idle passage; pitch flattened, cycle-aligned crossfade loop"),
 "engine-low": (lambda: engine_loop(D, [(21.1, 22.1)], 90, 118, 103.0, 256, chunk=20), -20, 0, [D], "On-throttle pull; pitch flattened to 103 Hz, cycle-aligned chunk loop"),
 "engine-mid": (lambda: engine_loop(D, [(22.05, 23.0)], 100, 140, 124.0, 304, chunk=20), -20, 0, [D], "On-throttle pull; pitch flattened to 124 Hz, cycle-aligned chunk loop"),
 "engine-high": (lambda: engine_loop(D, [(16.02, 16.82)], 132, 156, 147.0, 368, chunk=20), -20, 0, [D], "Held on-throttle passage; pitch flattened to 147 Hz, cycle-aligned chunk loop"),
 "engine-coast-low": (lambda: engine_loop(T, [(10.2, 14.4)], 76, 92, 84.0, 224, chunk=32, af="highshelf=f=2200:g=-9"), -20, -3, [T], "Steady unloaded running, stationary; high shelf -9 dB at 2.2 kHz, pitch flattened, cycle-aligned chunk loop"),
 "engine-coast-high": (lambda: engine_loop(T, [(38.5, 39.8)], 105, 125, 116.0, 288, chunk=32, af="highshelf=f=2200:g=-9"), -20, -3, [T], "Steady unloaded higher-rpm running, stationary; pitch flattened to 116 Hz, high shelf -9 dB at 2.2 kHz, cycle-aligned chunk loop"),
 "tire-scrub": (lambda: loop_noise(flatten(load("usc-dirtskid", 2.8, 2.4)), int(2.0 * SR), .3), -20, -4, ["usc-dirtskid"], "Steady part of the skid, levelled, crossfade loop"),
 "drift": (lambda: loop_tonal(flatten(load("bsb-2371", 4.55, 1.75)), int(1.5 * SR), .15), -20, -5, ["bsb-2371"], "Sustained squeal, levelled, phase-matched crossfade loop"),
 "roll-wood": (lambda: loop_noise(flatten(mix(load("usc-cart", 6.0, 4.6), load("usc-bowling", 4.2, 4.6), -3)), int(4.0 * SR), .5), -22, -6, ["usc-cart", "usc-bowling"], "Rolling cart layered with a ball rolling on a wooden lane, levelled, crossfade loop"),
 "rail-scrape": (lambda: loop_noise(flatten(load("usc-sideswipe", 5.0, 3.0, "highpass=f=250")), int(2.5 * SR), .35), -20, -4, ["usc-sideswipe"], "Long metal scrape, high-passed at 250 Hz, levelled, crossfade loop"),
 "jet-burn": (lambda: loop_noise(mix(load("usc-flamethrower", 50, 3.6), load("usc-torch", 12, 3.6, "highpass=f=400"), -6), int(3.0 * SR), .5), -20, -3, ["usc-flamethrower", "usc-torch"], "Flame thrower layered with torch hiss, crossfade loop"),
 "magnet-loop": (lambda: loop_tonal(load("bsb-2437", 3, 2.6), int(2.0 * SR), .2), -24, -8, ["bsb-2437"], "Steady hum, phase-matched crossfade loop"),
 "ambience-room": (lambda: loop_noise(load("bsb-2387", 8, 26, ch=2), int(24 * SR), 2.0), -38, 0, ["bsb-2387"], "Quiet passage, stereo, crossfade loop"),
 "ambience-hum": (lambda: loop_tonal(load("bsb-1157", 8, 9), int(8.0 * SR), .4), -28, -6, ["bsb-1157"], "Steady motor hum, phase-matched crossfade loop"),
}
# one-shots: name -> (ref, start, length, fade-out, gainDb[, {af, rate}])
W, S1, PN = "oga-woodmetal|", "oga-sfx1|", "oga-pans|cast iron clangs - Marker #"
SHOTS = {
 "engine-start": ("bsb-0281", .30, 1.9, .5, 0), "engine-lift": (T, 34.9, 1.5, .5, 0),
 "engine-pop-1": ("usc-backfire", 0, .55, .3, -4), "engine-pop-2": ("usc-backfire", 3.97, .55, .3, -4),
 "impact-wood-1": (W + "wood_hit_07.ogg", 0, .3, .08, 0), "impact-wood-2": (W + "wood_hit_09.ogg", 0, .3, .08, 0), "impact-wood-3": (W + "wood_hit_05.ogg", 0, .3, .08, 0),
 "impact-metal-1": (PN + "4.wav", 0, 1.0, .4, -3), "impact-metal-2": (PN + "6.wav", 0, 1.0, .4, -3), "impact-metal-3": (PN + "16.wav", 0, 1.0, .4, -3),
 "impact-plastic-1": ("bsb-0801", 7.695, .27, .12, 0), "impact-plastic-2": ("bsb-2895", .22, .42, .15, 0), "impact-plastic-3": ("bsb-2896", .22, .4, .15, 0),
 "impact-soft-1": ("bsb-1825", .04, .3, .15, -2), "impact-soft-2": ("bsb-1839", .84, .3, .15, -2),
 "land-1": ("bsb-1841", .56, .4, .2, 0), "land-2": ("bsb-1836", .39, .35, .15, 0),
 "skid-1": ("bsb-2370", .14, .95, .3, -5), "skid-2": ("bsb-2369", .12, 1.3, .4, -5),
 "jet-ignite": ("usc-flare", .22, 1.0, .4, 0), "boost-release": ("usc-launch", .05, .95, .35, -2),
 "charge-tick": ("bsb-1824", 1.477, .09, .04, -6),
 "star-1": ("bsb-1689", .01, .9, .6, -6), "star-2": ("bsb-1335", .03, .6, .3, -6), "star-3": ("bsb-1333", .02, .6, .3, -6),
 "itembox": (W + "wood_breaking_02.ogg", 0, .6, .15, -2), "item-roll": ("bsb-0316", 1.0, 1.2, .1, -6), "item-ready": ("bsb-1631", .02, 1.0, .5, -5),
 "butter": ("bsb-0495", 6.46, .5, .15, 0), "shield-up": ("bsb-1801", .24, .4, .15, -3), "shield-hit": ("bsb-0379", 0, .8, .4, -3),
 "berry-launch": ("bsb-0648", .22, .25, .1, -2), "berry-bounce-1": ("bsb-1045", .16, .2, .1, -4), "berry-bounce-2": ("bsb-1045", 3.09, .2, .1, -4),
 "berry-hit": (S1 + "plop_02.ogg", .095, .3, .1, 0), "whisk": ("bsb-1754", 5.0, 1.0, .3, -5),
 "whoosh-1": ("bsb-1795", .26, .35, .1, -4), "whoosh-2": ("bsb-1798", .15, .3, .1, -4),
 "fall": ("bsb-1796", .2, .5, .2, -3, {"rate": .5}), "respawn": ("bsb-2086", .14, 1.5, .6, -5),
 "countdown-tick": ("bsb-1588", .02, .2, .08, -3), "countdown-go": ("bsb-2531", .14, 1.1, .6, -3),
 "lap": ("bsb-0275", 0, .9, .3, -5), "finish": ("bsb-1926", .01, 3.0, 1.0, -3),
 "ui-move": ("bsb-0613", 2.924, .08, .03, -10), "ui-select": ("bsb-0321", .257, .08, .03, -7), "ui-back": ("bsb-2191", 0, .1, .03, -9),
 "kitchen-clink-1": ("bsb-1194", 3.17, .55, .25, -14), "kitchen-clink-2": ("bsb-1190", 9.65, .4, .2, -14), "kitchen-clink-3": ("bsb-2886", .32, 1.1, .5, -14),
 "kitchen-pour": ("bsb-1155", .75, 4.0, 1.0, -14), "kitchen-kettle": ("bsb-1351", 9.2, 5.0, 1.8, -18), "kitchen-tap": ("bsb-0652", .38, 3.2, .4, -16),
}
GAPS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "gaps.json")))

def encode(x, sr, dst, args):
    ch = 1 if x.ndim == 1 else x.shape[1]
    subprocess.run([FF, "-v", "error", "-y", "-f", "f32le", "-ar", str(sr), "-ac", str(ch), "-i", "-", "-map_metadata", "-1", *args, dst],
                   input=x.astype("<f4").tobytes(), check=True)

def main():
    used = {s for v in LOOPS.values() for s in v[3]} | {v[0].split("|")[0] for v in SHOTS.values()}
    os.makedirs(OUT, exist_ok=True); os.makedirs(os.path.dirname(MAN), exist_ok=True)
    with cf.ThreadPoolExecutor(6) as ex: list(ex.map(fetch, sorted(used)))
    old = json.load(open(MAN))["sounds"] if os.path.exists(MAN) else {}; sounds = {}
    for name, (fn, lvl, gain, ids, edits) in LOOPS.items():
        dst = f"{OUT}/{name}.flac"
        if ONLY and name not in ONLY and name in old: sounds[name] = old[name]; continue
        print(name); r = fn(); x, hz = r if isinstance(r, tuple) else (r, None)
        x = x - x.mean(0); x = x * db(lvl) / (loud(x) if hz else rms(x)); pk = np.abs(x).max()
        if pk > db(-1.5): x *= db(-1.5) / pk; print(f"    peak-limited to rms {20*np.log10(rms(x)):.1f} dB")
        encode(x, SR, dst, ["-c:a", "flac", "-sample_fmt", "s16", "-compression_level", "12"])
        e = dict(file=f"audio/{name}.flac", loop=True, gainDb=gain)
        if hz: e["baseHz"] = round(hz, 1)
        if hz: edits += '; loudness-matched (K-weighted)'
        e.update(durationSec=round(len(x) / SR, 4), source=ids[0], edits=edits + f"; 44.1 kHz {'stereo' if x.ndim > 1 else 'mono'}, rms {20*np.log10(rms(x)):.0f} dBFS")
        if len(ids) > 1: e["extraSources"] = ids[1:]
        sounds[name] = e
    for name, v in SHOTS.items():
        ref, t0, dur, fade, gain = v[:5]; o = v[5] if len(v) > 5 else {}
        if ONLY and name not in ONLY and name in old: sounds[name] = old[name]; continue
        x = oneshot(load(ref, t0, dur, **o), fade); x *= db(-3) / np.abs(x).max()
        encode(x, SR, f"{OUT}/{name}.m4a", ["-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart"])
        sid, _, mem = ref.partition("|")
        ed = f"{'file ' + mem + '; ' if mem else ''}cut {t0:g}-{t0+dur:g} s, trimmed, faded, mono, peak -3 dBFS"
        if o.get("rate"): ed += f", slowed to {o['rate']:g}x by resampling"
        sounds[name] = dict(file=f"audio/{name}.m4a", loop=False, gainDb=gain, durationSec=round(len(x) / SR, 3), source=sid, edits=ed)
    src = {k: {a: b for a, b in SRC[k].items() if a not in ("check", "path", "archive")} for k in sorted(used)}
    json.dump(dict(sounds=sounds, sources=src, gaps=GAPS), open(MAN, "w"), indent=2, ensure_ascii=False); open(MAN, "a").write("\n")

main()

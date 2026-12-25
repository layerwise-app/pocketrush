# Verification report

24 December 2026. Apple M4, 16 GB, macOS (Darwin 24.6), Google Chrome, production build unless noted. Three.js 0.188.0, Rapier 0.21.0, PeerJS 1.5.5.

## Calmer drift steering update

Latest changes. Where figures below differ, these apply.

- **Drift.** The stick now takes effect gradually during a drift, the nose swings less with it, and the tightest drift turn is lower. Handling mostly sets how quickly the stick acts, so low-handling karts are the calmest. From `tests/drift.test.ts`, turn rate in rad/s:

| Kart (handling) | Tightest drift, before | After | Change from a 0.1 s tap, before | After |
| --- | --- | --- | --- | --- |
| Nori (5) | 4.37 | 3.41 | 1.32 | 0.49 |
| Poko (3) | 4.13 | 3.14 | 1.23 | 0.34 |
| Bobo (2) | 4.01 | 3.00 | 1.18 | 0.27 |
| Kuma (1) | 3.89 | 2.85 | 1.13 | 0.21 |

- **Balance.** Average bot laps by kart: 18.0 to 19.5 s. Places on Normal over three races each: beginner 7, 8, 3; average 2, 2, 3; good 2, 1, 1.
- The tighten and widen test now allows 0.65 s to widen, was 0.45 s, because the stick is slower on purpose. The required difference is unchanged.
- 55 of 55 tests, type-check, build and a full solo race pass (WebGPU, p99 16.8 ms).
- **Online.** Protocol version 7, so everyone in a room must reload. Two-player relay races at 60 ms round trip complete, but with position jumps in some runs. Old and new builds run side by side, four rounds: old 0, 4, 1 jumps and one run that timed out; new 1, 5, 0 and 102 in the round where the old run timed out. The logged jumps come with 0.35 s or more of unacknowledged input, so they follow stalls, not the drift change. Where the stalls come from, the test machine or the game, is not established.
- **Pending:** a person's judgement of the new feel.

## Kart ratings, pace and rivals update

Where figures below differ, these apply.

- **Pace.** Top speed 36 to 31, boost 50 to 42, turning rate at top speed down about 17%, slower steering build-up. A bot lap takes about 18 s, was 15 s.
- **Ratings.** Speed, acceleration, weight, handling and traction, 1 to 5, 15 points per kart (`src/game/sim/karts.ts`). Weight is real mass in the physics. Average bot laps by kart: 17.7 to 18.6 s.
- **Race limit.** 60 s per lap, so 3 minutes for a race, and 30 s after the first finisher. Results now open even for a player who did not finish; before, that player was stuck. Time trial and practice stay open-ended.
- **Rivals.** Easy, Normal (default) and Hard. Bots hold less than top speed, make mistakes, skip some pads, and settle at different distances around the player. They never exceed their kart's own limits. Places of simulated players over three races each (`SWEEP=1 pnpm vitest run tests/balance.test.ts`); real players are pending:

| Player | Easy | Normal | Hard |
| --- | --- | --- | --- |
| Beginner | 2, 2, 1 | 3, 7, 6 | 8, 8, 7 |
| Average | 1, 6, 1 | 3, 3, 3 | 7, 8, 5 |
| Good | 1, 1, 1 | 3, 3, 1 | 5, 7, 4 |

- 54 of 54 tests, type-check, build and a full solo race pass. Three two-player relay races at 60 ms round trip pass; one had 2 position jumps, the others none.

## Realistic rendering update

Other captures in `docs/captures` show the earlier look; `realistic.jpg` shows this one.

- **Light.** The kitchen's bounced light is path-traced offline (`scripts/assets/light.mjs`) and stored in a 66 x 20 x 50 grid. Used on every tier.
- **Surfaces.** Scanned oak, walnut, plaster and cloth, lacquered bodywork and metal.
- **Fur.** Seven of the eight drivers have up to 52,000 separate hair strands each (`src/game/render/hair.ts`), combed, tufted, lit as hair and moved by the wind; fewer are drawn with distance. High, Medium and WebGL2; Low has none. Mint, the frog, stays smooth. This replaced an earlier layered fur.
- **WebGPU High only.** Screen-space reflections, ambient occlusion, temporal antialiasing, light shafts and per-pixel motion blur. WebGL2 runs the Medium path without these.
- **Frame time, eight karts, 1920x1080, dev server** (`scripts/verify/perf.mjs`; "uncapped" has vsync off):

| Path | Average | p50 | p99 |
| --- | --- | --- | --- |
| High, WebGPU, vsync | 60 FPS | 16.7 ms | 16.8 ms |
| High, WebGPU, uncapped | 142 FPS | 7.0 ms | 15.0 ms |
| Medium, WebGPU, uncapped | 247 FPS | 4.0 ms | 12.3 ms |
| Low, WebGPU, uncapped | 597 FPS | 1.0 ms | 16.7 ms |
| Medium, WebGL2, uncapped | 148 FPS | 6.6 ms | 11.9 ms |

- An earlier run the same day gave roughly half these uncapped rates on every path (High 64 FPS), including paths that had not changed, so the machine was probably busy then. Treat uncapped figures as a range. Slower machines and larger windows lower the resolution automatically.
- First visit compiles shaders behind the loading screen: 8.4 s measured once, about 1.5 s afterwards. In a 14 s run, no frame over 40 ms once racing began; entering a race still costs one frame of about 0.3 s, during the countdown.
- 48 of 48 tests, type-check and build pass. Before the new fur, a full solo race passed, and one two-player race over local WebRTC relay at 60 ms round trip passed with 0 warps.
- Flicker check, before the new fur: 786 one-frame discs, against 762 before this update.
- **Pending:** real phones, other GPUs, Safari and Firefox with the new renderer.

## Guards, ramps and flicker update

- **Guards.** Every edge is now guarded; the original art left many open. Added guards copy the original cross-section. All guards collide up to about 3.3 units, taller than the visible 1.3, so a hop cannot clear them. 0 of 316 direct shots and 0 of 120 boosted hops got over. Three eight-bot races had no falls; the previous version had 2 to 5 per race.
- **Ramps.** Four optional jump ramps. Air time 0.5 to 1.0 s, landing 26 to 53 units on. Pressing hop on the ramp or in the air performs a trick that boosts on landing.
- **Item boxes.** 64% of their former size, with a smaller pickup radius.
- **Flicker.** Single over-bright pixels were spread by the bloom effect into one-frame discs about 50 pixels wide. Bloom input is now capped, scenery is less shiny and the rail reflectors no longer glow. `scripts/verify/flicker.mjs` counts such discs at five places: 3,027 without the cap, 762 with it. In the flash maps viewed, what remains is moving scenery and item boxes.
- 48 of 48 tests pass.
- **Freeze fixed.** A rival's lightweight model compiled its shader mid-race, once stalling 0.9 s on WebGPU. Both detail levels are now prepared while loading; `scripts/verify/stalls.mjs` shows no shader builds during a race. 1080p High on WebGPU: 61 FPS, p99 16.8 ms, longest frame 33 ms.

## Speed and boost pad update

Later the same day, after the first playtest reported that driving felt slow. **Handling, lap time and frame-rate figures in the sections below predate this update.**

| | Before | Now |
| --- | --- | --- |
| Top speed / boost speed | 26.5 / 35 units/s | 36 / 50 units/s |
| Speedometer | 63 / 83 km/h | 86 / 119 km/h |
| Ten bot laps | 20.5 to 22.1 s | 14.8 to 16.8 s |
| Camera height, view angle at speed / boosting | 3.55 units, 66 / 72 degrees | 2.75 units, 79 / 92 degrees |

- Ten boost pads. Each fires once per crossing and reaches 50 units/s. No pad overlaps the starting grid. Also driven with real key presses on WebGPU and WebGL2.
- 44 of 44 tests pass, with deck tracking now tested at 50 units/s (worst height error 0.27) and guards at 58 (0 of 134 shots through).
- 1080p, eight karts: 60 FPS with p99 16.8 ms on High and Low with vsync. Uncapped: 153 FPS on High, 101 on the WebGL2 fallback. The Mac was under other load during these runs.
- Online at 60 ms RTT, 8 ms jitter, 1% loss, two clients, partial races run one at a time: two of four had no visible jumps. The other two had 1 and 3, each alongside about 30 lost snapshots. The likely cause is the loaded machine, but this is not proven. The full online race, reconnect and eight-client runs have not been repeated.

## Completed

**Automated (`pnpm test`, 42 checks).** Manoeuvres at 120 Hz, measured results:

| Test | Result |
| --- | --- |
| Deck collider against the visible boards | 21,717 vertices, worst gap 0.031 units |
| Guard colliders against the visible rails | 17,868 vertices, none misplaced |
| Whole lap at boost speed, incl. seam and both bridge decks | worst ride-height error 0.085 units |
| Quick steering tap | no reversals, zero residual yaw |
| Slalom | 26.5 u/s kept, 0.08 rad slip |
| Rail scrape | 26 to 21 u/s at worst, 25.4 on exit |
| Guard tunnelling at 42 u/s | 0 of 134 shots |
| Boosted landing | settled in 0.20 s |
| Fall recovery | 0.76 s, no progress gained |
| Eight-kart pile-up | peak height 1.45 units, no spins or launches |
| 30, 60, 120 render FPS | identical final state |
| Three eight-bot races, ten solo laps | all finish; laps 20.5 to 22.1 s |

Also covered: every item, one hit from simultaneous hits, ordered gates, wrong way, packet codec, reconnect, input flood.

**Browser (`scripts/verify`).** Complete solo race, results, rematch, pause and quit; all eight karts; keyboard, emulated gamepad, emulated two-finger touch; settings; credits; no console errors. A key press turns the kart within two rendered frames (about 22 ms, excluding keyboard and display latency).

**Frame times**, 1920x1080, eight karts, nothing else running:

| Tier, backend | FPS | p50 / p95 / p99 / max ms |
| --- | --- | --- |
| High, WebGPU (`apple metal-3`), vsync | 60 | 16.7 / 16.7 / 16.8 / 16.8 |
| High, WebGPU, uncapped | 267 | 3.5 / 6.8 / 12.0 / 16.0 |
| Low, WebGPU, uncapped | 726 | 1.1 / 2.7 / 4.0 / 15.2 |
| Medium, WebGL2 fallback, uncapped | 143 | 6.9 / 9.4 / 11.4 / 15.8 |

156 to 190 draw calls, about 1 M triangles, 67 to 90 MB JS heap, 0.25 to 0.5 ms per physics step. Uncapped figures are frame submissions in headless Chrome, not a 120 Hz display test. Download: about 9.5 MB of models plus 4.8 MB of audio. Menu ready in about 0.4 s from a local server.

**Audio.** All 67 files decode. In a recorded race the mix measured -22.3 LUFS with a -4.2 dBTP peak.

**Not repeated on the final build.** These ran on slightly earlier builds: the scripted solo race with results and rematch, the audio loudness measurement (taken before the engine pitch range was widened), and the eight-client network run (taken before the stale-snapshot limit was raised to 700 bytes). The automated tests, frame times, all-kart check and full three-lap online race were run on the final code.

## Simulated conditions

Separate Chrome processes on one Mac, racing over real WebRTC. A local TURN relay delayed and dropped the actual packets. Karts were driven by bots through the normal input path; these were not human players.

| RTT / jitter / loss | Correction p50 / p95 / max (units) | Visible warps |
| --- | --- | --- |
| 20 / 2 ms / 0% | 0 / 0.09 / 1.39 | 0 |
| 60 / 8 ms / 1% | 0 / 0.11 / 1.99 | 0 |
| 60 / 8 ms / 1%, full three laps | 0.02 / 0.45 / 1.35 | 0 |
| 120 / 10 ms / 2% | 0 / 0.07 / 0.55 | 0 |
| 120 / 15 ms / 3% | 0.02 / 0.10 / 0.59 | 0 |

- Eight clients: 810 kbps host upload, 485-byte snapshots, 0 warps.
- State channel read back as `ordered: false`, `maxRetransmits: 0`; the event channel as ordered with retransmission.
- Severed mid-race: back in 0.8 s direct, 1.2 s through the relay. Results matched on every client, rematch worked, and guests were told when the host left.
- Joining through PeerJS's public server worked, with a direct route on the same machine.

## What tuning improved

- Drifting laps are about 2.5 s faster than grip laps (20.5 against 23 s), after stopping a hop from re-arming several drifts.
- Contact spin is capped at 3 rad/s (it reached 7.4), so pile-ups shove rather than spin.
- Host input delay fell from 8 queued frames to 2 to 5.
- Kitchen draw calls fell from about 360 to 84 and each kart from 80 to 130 meshes to 7 or 8.

## Not yet tested

- **People.** Handling, difficulty, item balance and camera comfort have only been judged by measurement and bots.
- **Listening.** Nobody has heard the mix on headphones, laptop speakers or a phone.
- **Hardware.** Real phones, a real gamepad and its vibration, a midrange Windows PC, a 120 Hz display, Safari and Firefox.
- **Networks.** Separate devices or networks, a public TURN server, long sessions.

## Known gaps

- **Engine sound.** No redistributable recording of a kart under load was found. On-load bands are a two-stroke dirt bike, coast bands a Tomos 50 cc racer, idle a Yamaha. Expect a change of tone on lift-off. Other stand-ins are listed under `gaps` in `src/game/audio/manifest.json`.
- **USC archive sounds** are marked CC0 by the uploading archive; individual recordists are not documented.
- **Not used:** KTX2 textures and GPU compute particles. Only two textures are large, and CPU particles did not show up in the profile.
- The host's browser tab owns the race. If it closes, the room ends.

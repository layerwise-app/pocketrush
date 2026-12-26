<a href="https://layerwise.app"><img src="https://layerwise.app/powered-by.png" alt="Powered by Layerwise" width="174" height="28" /></a>

# Pocket Rush

A browser kart racer on a kitchen table. Three.js WebGPU, Rapier physics, PeerJS multiplayer, TanStack Start.

## Run

    pnpm install
    pnpm dev            # development server
    pnpm test           # physics, rules, codec and mesh checks
    pnpm check-types
    pnpm build          # production build in dist/
    pnpm preview        # serve the production build

URL options: `?dev` (telemetry, collider overlay, live tuning), `?quality=high|medium|low`, `?renderer=webgl`, `?room=CODE`, `?relay` (force TURN), `?autopilot` (a bot drives your kart, for soak tests).

## Controls

| | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | Arrows or A D | Left stick, D-pad | Left pad |
| Accelerate / brake | Up W / Down S | RT A / LT B | Automatic / Brake |
| Hop and drift | Space or Left Shift | Bumpers | Drift |
| Item | E or Enter | X Y | Item |
| Look back, return to track, pause | C, R, Esc | Right stick click, none, Start | none, none, Pause |

Keys can be changed in Settings.

## Layout

- `src/game/sim`: the game itself, with no rendering. 120 Hz fixed step. Handling numbers and presets are in `tuning.ts`, kart ratings in `karts.ts`, rival levels in `bot.ts`, item rules in `items.ts`. Boost pads are listed in `track.ts` (`PADS`), jump ramps next to them (`RAMPS`).
- `src/game/session`: local, host and guest races behind one interface.
- `src/game/net`: packet codec, WebRTC link, rooms. Setup: [docs/multiplayer.md](docs/multiplayer.md).
- `src/game/render`, `audio`, `input`, `ui`. In `render`, `surface.ts` holds the materials, `hair.ts` grows the drivers' fur, `light.ts` reads the baked room light and `post.ts` is the full WebGPU frame used on High.
- `scripts/assets/light.mjs` path-traces the kitchen's bounced light into `public/light/room.bin`. Rerun it if the kitchen or its lamps change (`RAYS=56`, under a minute).
- `scripts/assets`: rebuilds `public/models` from the original art (`POCKET_RUSH_SRC`). `scripts/audio`: rebuilds `public/audio`.
- `scripts/verify`: browser checks. Results: [docs/verification.md](docs/verification.md).

## Credits

Wood, plaster and cloth surfaces are CC0 scans from [Poly Haven](https://polyhaven.com): `laminate_floor_02`, `wood_table_001`, `beige_wall_001`, `terry_cloth`.

Every sound is an edited real recording. Titles, authors, licences, source URLs and edits are in `src/game/audio/manifest.json` and on the in-game Credits screen. The Tomos D9 engine recording is CC BY 4.0 and must stay credited.

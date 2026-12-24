# Multiplayer setup

One player hosts; every guest connects only to the host (star topology). The host runs the authoritative simulation. PeerJS handles signalling, WebRTC carries the race.

Without any configuration the game uses PeerJS's public PeerServer and public STUN. That is fine for trying it out. For a real release run your own PeerServer and add a TURN relay, because some networks cannot connect directly.

## Settings

Read by `src/routes/api/ice.ts` on the server and never bundled into the client. Set them as environment variables or secrets on the deployed app.

| Name | Meaning |
| --- | --- |
| `PEER_HOST`, `PEER_PORT`, `PEER_PATH`, `PEER_SECURE` | Your PeerServer. Defaults: port 443, path `/`, secure. |
| `STUN_URLS` | Comma-separated `stun:` URLs. |
| `TURN_URLS` | Comma-separated `turn:` / `turns:` URLs. Include a `turns:` URL on port 443 for strict firewalls. |
| `TURN_SECRET` | Shared secret for coturn's REST scheme. The server signs a username that expires; the secret never leaves it. |
| `TURN_TTL` | Credential lifetime in seconds. Default 7200, allowed 300 to 86400. |

## PeerServer

`PORT=9000 PEER_PATH=/ PROXIED=true pnpm signal`, behind a TLS proxy (Caddy: `signal.example.com { reverse_proxy localhost:9000 }`). It needs a Node host; it cannot run in the app's Worker.

## TURN (coturn)

    use-auth-secret
    static-auth-secret=<same value as TURN_SECRET>
    realm=example.com
    cert=/path/fullchain.pem
    pkey=/path/privkey.pem
    no-multicast-peers

The site must be served over HTTPS. WebRTC and WebGPU both need a secure context (localhost is exempt).

## Channels

| Channel | Settings | Carries |
| --- | --- | --- |
| PeerJS data connection | ordered, retransmitted | Lobby, start, race events |
| `state`, negotiated id 100 | `ordered: false`, `maxRetransmits: 0` | 60 Hz input with 12 frames of history, 30 Hz snapshots |

PeerJS 1.5.5's `reliable: false` only sets `ordered: false`; packets are still retransmitted. That is why state has its own channel. `Link.channels()` reports the negotiated values.

If the host leaves, the room closes. Guests who drop have five retries and keep their seat; a bot drives their kart meanwhile. Room state lives only in the host's browser tab.

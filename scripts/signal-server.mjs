// Self-hosted PeerServer for signalling. PORT=9000 PEER_PATH=/ node scripts/signal-server.mjs
import { PeerServer } from 'peer';
const port = Number(process.env.PORT ?? 9000), path = process.env.PEER_PATH ?? '/';
PeerServer({ port, path, proxied: process.env.PROXIED === 'true', allow_discovery: false, concurrent_limit: 5000 }, () => console.log(`PeerServer listening on ${port}${path}`));

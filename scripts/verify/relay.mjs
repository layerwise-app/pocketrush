// TURN relay that delays, jitters and drops the real WebRTC packets it forwards. Test use only.
import { createRequire } from 'node:module'; import dgram from 'node:dgram';
const Turn = createRequire(import.meta.url)('node-turn');
export function relay({ port, delay = 0, jitter = 0, loss = 0 }) {
  const stats = { sent: 0, dropped: 0 }, send = dgram.Socket.prototype.send;
  // Only the client-facing socket is impaired, so each direction is hit exactly once.
  dgram.Socket.prototype.send = function (...a) { let p = 0; try { p = this.address().port; } catch { /* unbound */ } if (p !== port) return send.apply(this, a); stats.sent++; if (Math.random() * 100 < loss) { stats.dropped++; const cb = a.at(-1); if (typeof cb === 'function') cb(null, 0); return; } const wait = Math.max(0, delay + (Math.random() * 2 - 1) * jitter); if (wait < 0.5) return send.apply(this, a); a[0] = Buffer.from(a[0]); setTimeout(() => { try { send.apply(this, a); } catch { /* closed */ } }, wait); };
  const t = new Turn({ listeningPort: port, listeningIps: ['127.0.0.1'], relayIps: ['127.0.0.1'], minPort: port + 1000, maxPort: port + 1900, authMech: 'long-term', credentials: { test: 'test' }, realm: 'pocketrush', debugLevel: 'OFF' }); t.start(); return { stats, stop: () => t.stop() };
}

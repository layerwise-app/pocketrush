import { createFileRoute } from '@tanstack/react-router';
import { env } from 'cloudflare:workers';

/** Optional settings; see docs/multiplayer.md. Only short-lived credentials ever leave the server. */
type NetEnv = { TURN_URLS?: string; TURN_SECRET?: string; TURN_TTL?: string; STUN_URLS?: string; PEER_HOST?: string; PEER_PORT?: string; PEER_PATH?: string; PEER_SECURE?: string };
const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
async function turnCredential(secret: string, username: string) {
  const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(username)))));
}
export const Route = createFileRoute('/api/ice')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const site = request.headers.get('sec-fetch-site'); if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 });
        const e = env as unknown as NetEnv, stun = list(e.STUN_URLS), turn = list(e.TURN_URLS), iceServers: RTCIceServer[] = [{ urls: stun.length ? stun : ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
        if (turn.length && e.TURN_SECRET) { const ttl = Math.min(86400, Math.max(300, Number(e.TURN_TTL) || 7200)), username = `${Math.floor(Date.now() / 1000) + ttl}:pocketrush`; iceServers.push({ urls: turn, username, credential: await turnCredential(e.TURN_SECRET, username) }); }
        const signal = e.PEER_HOST ? { host: e.PEER_HOST, port: Number(e.PEER_PORT) || 443, path: e.PEER_PATH || '/', secure: e.PEER_SECURE !== 'false' } : null;
        return Response.json({ iceServers, relay: iceServers.length > 1, signal }, { headers: { 'cache-control': 'no-store' } });
      }
    }
  }
});

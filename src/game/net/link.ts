import { Peer, type DataConnection, type PeerOptions } from 'peerjs';
export type NetConfig = { iceServers: RTCIceServer[]; relay: boolean; signal: { host: string; port: number; path: string; secure: boolean; key?: string } | null };
export async function netConfig(): Promise<NetConfig> { const r = await fetch('/api/ice', { cache: 'no-store' }); if (!r.ok) throw new Error('Could not load the connection settings'); return r.json() as Promise<NetConfig>; }
export function openPeer(c: NetConfig, id?: string, relayOnly = false): Promise<Peer> {
  const o: PeerOptions = { debug: 1, config: { iceServers: c.iceServers, iceTransportPolicy: relayOnly ? 'relay' : 'all' }, ...(c.signal ?? {}) };
  return new Promise((ok, no) => { const p = id ? new Peer(id, o) : new Peer(o), t = setTimeout(() => { p.destroy(); no(new Error('The matchmaking server did not answer')); }, 12000); p.once('open', () => { clearTimeout(t); ok(p); }); p.once('error', (e) => { clearTimeout(t); p.destroy(); no(e); }); });
}
export type ChannelInfo = { label: string; ordered: boolean; maxRetransmits: number | null; maxPacketLifeTime: number | null; protocol: string; state: string };
const info = (c: RTCDataChannel): ChannelInfo => ({ label: c.label, ordered: c.ordered, maxRetransmits: c.maxRetransmits, maxPacketLifeTime: c.maxPacketLifeTime, protocol: c.protocol, state: c.readyState });
/** After a loss SCTP shrinks its window and queues. One snapshot may wait (a slow frame
 * steps twice); beyond that the next state supersedes it. */
const HIGH_WATER = 700;
/**
 * One player's connection. PeerJS supplies signalling and the reliable, ordered JSON channel. Its
 * `reliable: false` option only clears `ordered` and still retransmits, so time-sensitive state uses a
 * second pre-negotiated channel on the same RTCPeerConnection with maxRetransmits = 0.
 */
export class Link {
  fast: RTCDataChannel; onFast: (b: ArrayBuffer) => void = () => {}; onMessage: (m: Record<string, unknown>) => void = () => {}; onClose: () => void = () => {}; closed = false; dropped = 0; sentBytes = 0; recvBytes = 0; peakBuffered = 0; route: 'direct' | 'relay' | 'unknown' = 'unknown'; private quiet = 0; private poll;
  constructor(readonly conn: DataConnection) {
    this.fast = conn.peerConnection.createDataChannel('state', { negotiated: true, id: 100, ordered: false, maxRetransmits: 0 }); this.fast.binaryType = 'arraybuffer';
    this.fast.onmessage = (e: MessageEvent<ArrayBuffer>) => { this.recvBytes += e.data.byteLength; this.onFast(e.data); };
    conn.on('data', (d) => { if (typeof d !== 'string' || d.length > 65536) return; try { const m: unknown = JSON.parse(d); if (m && typeof m === 'object') this.onMessage(m as Record<string, unknown>); } catch { /* malformed */ } });
    conn.on('close', this.end); conn.on('error', this.end); conn.peerConnection.addEventListener('connectionstatechange', this.watch); this.poll = setInterval(() => void this.findRoute(), 3000); void this.findRoute();
  }
  private watch = () => { const s = this.conn.peerConnection?.connectionState; clearTimeout(this.quiet); if (s === 'failed' || s === 'closed') this.end(); else if (s === 'disconnected') this.quiet = setTimeout(this.end, 5000) as unknown as number; };
  private end = () => { if (this.closed) return; this.closed = true; clearInterval(this.poll); clearTimeout(this.quiet); try { this.conn.close(); } catch { /* already gone */ } this.onClose(); };
  send(m: object) { if (!this.closed && this.conn.open) void this.conn.send(JSON.stringify(m)); }
  /** Sends now or not at all: a queued snapshot is already obsolete. */
  sendFast(b: ArrayBuffer) { const c = this.fast; if (this.closed || c.readyState !== 'open') return false; this.peakBuffered = Math.max(this.peakBuffered, c.bufferedAmount); if (c.bufferedAmount > HIGH_WATER) { this.dropped++; return false; } c.send(b); this.sentBytes += b.byteLength; return true; }
  private async findRoute() { const pc = this.conn.peerConnection; if (!pc || this.closed) return; try { const s = await pc.getStats(); s.forEach((r: { type: string; selectedCandidatePairId?: string }) => { if (r.type !== 'transport' || !r.selectedCandidatePairId) return; const p = s.get(r.selectedCandidatePairId) as { localCandidateId: string; remoteCandidateId: string }, a = s.get(p.localCandidateId) as { candidateType: string }, b = s.get(p.remoteCandidateId) as { candidateType: string }; this.route = a?.candidateType === 'relay' || b?.candidateType === 'relay' ? 'relay' : 'direct'; }); } catch { /* closing */ } }
  channels() { return [info(this.fast), ...(this.conn.dataChannel ? [info(this.conn.dataChannel)] : [])]; }
  close() { this.end(); }
}
/** Keeps a hidden host tab stepping: timers in a worker are not throttled like the page's. */
export function backgroundTicker(cb: () => void) { const url = URL.createObjectURL(new Blob(['setInterval(()=>postMessage(0),16)'], { type: 'text/javascript' })), w = new Worker(url); URL.revokeObjectURL(url); w.onmessage = cb; return () => w.terminate(); }

import WebSocket, { Server as WSServer } from 'ws';
import http from 'http';
import { setDonkeyBroadcaster, DonkeyEvent } from '../services/donkey-store';

const wss = new WSServer({ noServer: true });

// in-mem cache for snapshot publishes
const snapshot: Map<string, number> = new Map(); // mint → pct

function broadcast(ev: DonkeyEvent) {
  snapshot.set(ev.mint, ev.pct);
  const msg = JSON.stringify({ type: 'doubleDonkey', ...ev });
  wss.clients.forEach(c => c.readyState === WebSocket.OPEN && c.send(msg));
}

// expose broadcast to donkey-store
setDonkeyBroadcaster(broadcast);

export function attachDoubleDonkeyWs(server: http.Server) {
  server.on('upgrade', (req, sock, head) => {
    if (req.url === '/double-donkey') {
      wss.handleUpgrade(req, sock as any, head, ws => {
        wss.emit('connection', ws, req);
      });
    } else {
      sock.destroy();
    }
  });

  wss.on('connection', ws => {
    // send snapshot of all cached mints
    const now = Date.now() / 1000;
    snapshot.forEach((pct, mint) => {
      const ev: DonkeyEvent = { mint, pct, blockTime: now };
      ws.send(JSON.stringify({ type: 'doubleDonkey', ...ev }));
    });
  });
}

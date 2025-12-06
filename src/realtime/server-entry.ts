import http from 'http';
import dotenv from 'dotenv';
import { startRealtimeServer } from './realtime-server';

dotenv.config();

const port = Number(process.env.REALTIME_ONLY_PORT ?? 4002);

console.log(`[Realtime] Standalone entry starting on port ${port}`);

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Realtime server is running');
});

server.listen(port, () => {
  console.log(`[Realtime] Standalone server listening on port ${port}`);
});

startRealtimeServer(server);


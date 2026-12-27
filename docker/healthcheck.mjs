// Liveness probe for both TLS modes. /api/health is 200 also when Immich is down,
// so an Immich outage does not mark this container unhealthy.
import http from 'node:http';
import https from 'node:https';

const tls = (process.env.TLS_MODE ?? 'files') === 'files';
const req = (tls ? https : http).get(
  {
    host: '127.0.0.1',
    port: process.env.PORT ?? 8443,
    path: '/api/health',
    // loopback only: the certificate is issued for the public name, not 127.0.0.1
    rejectUnauthorized: false,
    timeout: 4000,
  },
  (res) => process.exit(res.statusCode === 200 ? 0 : 1),
);
req.on('timeout', () => process.exit(1));
req.on('error', () => process.exit(1));

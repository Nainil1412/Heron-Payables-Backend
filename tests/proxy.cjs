// Test-only same-origin bridge: Chromium inside the test container uses
// localhost:8088 just like a person visiting the host's published application.
// This preserves the real CSRF origin checks without host-network privileges.
const http = require('node:http');
const server = http.createServer((req, res) => {
  const upstream = http.request(
    {
      hostname: process.env.UPSTREAM_HOST || 'web',
      port: Number(process.env.UPSTREAM_PORT || 80),
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    (response) => {
      res.writeHead(response.statusCode || 502, response.headers);
      response.pipe(res);
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502);
    res.end('Test bridge unavailable');
  });
  req.on('aborted', () => upstream.destroy());
  req.pipe(upstream);
});
server.listen(Number(process.env.PROXY_PORT || 8088), '127.0.0.1');

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * Starts a strictly local 127.0.0.1 HTTP server serving only synthetic static
 * files from the pinned upstream Playwright assets directory.
 * No cookies, credentials, external requests, or writable endpoints.
 */
export async function startLocalFixtureServer(assetsDir) {
  const root = resolve(assetsDir);

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      const rawPath = decodeURIComponent(reqUrl.pathname);
      const safeRel = normalize(rawPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = resolve(root, '.' + sep + safeRel.replace(/^[/\\]+/, ''));

      if (fullPath !== root && !fullPath.startsWith(root + sep)) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      const info = await stat(fullPath).catch(() => null);
      if (!info || !info.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found: ' + rawPath);
        return;
      }

      const body = await readFile(fullPath);
      const contentType = MIME_TYPES[extname(fullPath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {
        'content-type': contentType,
        'content-length': body.byteLength,
        'cache-control': 'no-store',
      });
      if (req.method === 'HEAD') res.end();
      else res.end(body);
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Internal Error: ' + (error?.message || String(error)));
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const prefix = `http://127.0.0.1:${port}`;

  return {
    port,
    prefix,
    emptyPage: `${prefix}/empty.html`,
    assetsDir: root,
    async close() {
      await new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

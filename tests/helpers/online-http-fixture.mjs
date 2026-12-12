import { createServer } from 'node:http';
import { Readable } from 'node:stream';

// Browser route interception does not cover WebKit service-worker subrequests.
// Serve the synthetic API on the same local HTTP origin as the unchanged game
// assets, so the real service worker and signed content gate remain exercised.
export async function createOnlineHttpFixture(assetOrigin, handleApi) {
  const source = new URL(assetOrigin);
  if (source.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(source.hostname)) {
    throw Error('Online HTTP fixtures may proxy only the local test asset server');
  }
  const errors = [];
  const requests = [];
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname.startsWith('/api/')) {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = Buffer.concat(chunks).toString('utf8');
        const headers = Object.fromEntries(Object.entries(request.headers).map(([key, value]) =>
          [key, Array.isArray(value) ? value.join(', ') : value]));
        const origin = 'http://127.0.0.1:' + server.address().port;
        requests.push({ path: url.pathname, method: request.method, headers, body });
        const fakeRequest = { url: () => new URL(request.url, origin).href, headers: () => headers,
          method: () => request.method, postDataJSON: () => JSON.parse(body) };
        await handleApi({ request: () => fakeRequest, fulfill: ({ status = 200, contentType, body: value = '', headers: extra = {} }) => {
          response.writeHead(status, { 'Content-Type': contentType || 'application/json', 'Cache-Control': 'no-store', ...extra });
          response.end(value);
        } });
        if (!response.writableEnded) throw Error('The local API fixture did not finish its response');
        return;
      }
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405); response.end(); return;
      }
      // This local test-server hint keeps its explicit development marker out
      // of signed release checks. It is never forwarded to the game API.
      const headers = { 'X-ZVT-Published-Assets': '1' };
      for (const name of ['range', 'if-range']) if (request.headers[name]) headers[name] = request.headers[name];
      const upstream = await fetch(new URL(url.pathname + url.search, source), { method: request.method, headers, redirect: 'error' });
      const outputHeaders = Object.fromEntries(upstream.headers);
      for (const name of ['connection', 'keep-alive', 'transfer-encoding']) delete outputHeaders[name];
      response.writeHead(upstream.status, outputHeaders);
      if (upstream.body) Readable.fromWeb(upstream.body).on('error', error => response.destroy(error)).pipe(response);
      else response.end();
    } catch (error) {
      errors.push(error);
      if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      response.end('Local test fixture failed');
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (errors.length) throw new AggregateError(errors, 'Local online HTTP fixture failed');
    },
  };
}

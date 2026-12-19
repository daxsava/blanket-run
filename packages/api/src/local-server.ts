/**
 * Local stand-in for API Gateway: turns a Node HTTP request into an HTTP API v2 event and calls the
 * exact same Lambda handler that runs in AWS.
 */
import { createServer } from 'node:http';
import type { Event } from './http.ts';
import { handler } from './handler.ts';

const port = Number(process.env.API_PORT ?? 3001);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;

  const event = {
    version: '2.0',
    routeKey: '$default',
    rawPath: url.pathname,
    rawQueryString: url.searchParams.toString(),
    queryStringParameters: Object.fromEntries(url.searchParams),
    headers,
    body: chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined,
    isBase64Encoded: false,
    requestContext: { http: { method: req.method ?? 'GET', path: url.pathname } },
  } as unknown as Event;

  const started = Date.now();
  const result = await handler(event);
  res.writeHead(result.statusCode ?? 200, result.headers as Record<string, string>);
  res.end(result.body);
  console.log(`${req.method} ${url.pathname} → ${result.statusCode} (${Date.now() - started} ms)`);
}).listen(port, () => {
  console.log(`Blanket Run API (local Lambda adapter) on http://localhost:${port}  AUTH_MODE=${process.env.AUTH_MODE ?? 'cognito'}`);
});

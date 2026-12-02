import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import type { SignedFeed } from '../announcements/feed.js';
import type { PushTokensRepo } from '../db/push-tokens-repo.js';
import type { Logger } from '../logger.js';
import type { WindowRateLimiter } from './rate-limit.js';

export const FEED_PATH = '/v1/announcements';
export const PUSH_TOKENS_PATH = '/v1/push-tokens';

const HttpStatus = {
  OK: 200,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  PAYLOAD_TOO_LARGE: 413,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
} as const;

const ErrorCode = {
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  INVALID_BODY: 'INVALID_BODY',
  BODY_TOO_LARGE: 'BODY_TOO_LARGE',
  RATE_LIMITED: 'RATE_LIMITED',
  FEED_NOT_READY: 'FEED_NOT_READY',
} as const;

const MAX_BODY_BYTES = 1024;
const REQUEST_TIMEOUT_MS = 10_000;
const FEED_CACHE_SECONDS = 60;
const EXPO_TOKEN_PATTERN = /^Expo(nent)?PushToken\[[\w-]{1,200}\]$/;
const tokenBodySchema = z.object({ token: z.string().regex(EXPO_TOKEN_PATTERN) }).strict();

export interface HttpServerDeps {
  readonly feed: () => SignedFeed | null;
  readonly tokens: PushTokensRepo;
  /** Limits POST /v1/push-tokens per client IP. */
  readonly limiter: WindowRateLimiter;
  /** Behind nginx: take the client IP from X-Real-IP instead of the socket. */
  readonly isBehindProxy: boolean;
  readonly log: Logger;
  readonly now: () => number;
}

export interface RunningHttpServer {
  readonly port: number;
  close(): Promise<void>;
}

class BodyTooLargeError extends Error {}

function send(res: ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, {
    'x-content-type-options': 'nosniff',
    ...(body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' }),
  });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  send(res, status, { error: { code, message } });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function serveFeed(res: ServerResponse, feed: SignedFeed | null): void {
  if (!feed) {
    sendError(res, HttpStatus.SERVICE_UNAVAILABLE, ErrorCode.FEED_NOT_READY, 'feed not ready');
    return;
  }
  // `*` on purpose: a public, signed, credential-free document that the desktop renderer
  // fetches cross-origin. Clients trust the signature, not the transport.
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('cache-control', `public, max-age=${FEED_CACHE_SECONDS}`);
  send(res, HttpStatus.OK, feed);
}

function clientIp(req: IncomingMessage, isBehindProxy: boolean): string {
  const header = req.headers['x-real-ip'];
  if (isBehindProxy && typeof header === 'string' && header) return header;
  return req.socket.remoteAddress ?? 'unknown';
}

async function registerToken(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HttpServerDeps,
): Promise<void> {
  if (!deps.limiter.tryHit(clientIp(req, deps.isBehindProxy), deps.now())) {
    sendError(res, HttpStatus.TOO_MANY_REQUESTS, ErrorCode.RATE_LIMITED, 'too many requests');
    return;
  }
  let json: unknown;
  try {
    json = JSON.parse(await readBody(req));
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      sendError(res, HttpStatus.PAYLOAD_TOO_LARGE, ErrorCode.BODY_TOO_LARGE, 'body too large');
      return;
    }
    json = null;
  }
  const body = tokenBodySchema.safeParse(json);
  if (!body.success) {
    const message = 'expected {"token": "ExponentPushToken[...]"}';
    sendError(res, HttpStatus.BAD_REQUEST, ErrorCode.INVALID_BODY, message);
    return;
  }
  deps.tokens.register(body.data.token, deps.now());
  send(res, HttpStatus.NO_CONTENT);
}

async function route(req: IncomingMessage, res: ServerResponse, deps: HttpServerDeps) {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  const routes: Record<string, Record<string, () => void | Promise<void>>> = {
    [FEED_PATH]: { GET: () => serveFeed(res, deps.feed()) },
    [PUSH_TOKENS_PATH]: { POST: () => registerToken(req, res, deps) },
  };
  const handlers = routes[path];
  if (!handlers) {
    sendError(res, HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'not found');
    return;
  }
  const handler = handlers[req.method ?? ''];
  if (!handler) {
    res.setHeader('allow', Object.keys(handlers).join(', '));
    sendError(res, HttpStatus.METHOD_NOT_ALLOWED, ErrorCode.METHOD_NOT_ALLOWED, 'not allowed');
    return;
  }
  await handler();
}

/** Serves the signed feed and the Expo token registration. Nothing else is exposed. */
export async function startHttpServer(
  port: number,
  host: string,
  deps: HttpServerDeps,
): Promise<RunningHttpServer> {
  const server = createServer((req, res) => {
    const startedAt = Date.now();
    route(req, res, deps)
      .catch((error: unknown) => {
        deps.log.error('http request failed', { path: req.url, error });
        if (!res.headersSent) send(res, HttpStatus.INTERNAL_ERROR);
      })
      .finally(() => {
        const fields = { method: req.method, path: req.url, status: res.statusCode };
        deps.log.debug('http request', { ...fields, durationMs: Date.now() - startedAt });
      });
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = REQUEST_TIMEOUT_MS;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

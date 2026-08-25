/**
 * Локальный веб-сервер: JSON API + статика.
 *
 * Слушает только 127.0.0.1. Аутентификации нет и не предполагается — это
 * персональный инструмент на одной машине. Привязка к loopback здесь и есть
 * граница доступа, поэтому её нельзя менять на 0.0.0.0 «чтобы посмотреть с
 * телефона», не добавив авторизацию.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, resolve, sep } from 'node:path';

import * as svc from '../core/service.ts';
import { RuleError } from '../core/types.ts';
import { PROJECT_ROOT, resolveDbPath, closeDb } from '../db/db.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 4275);

/** Сборка React-приложения (vite build). В разработке фронтенд отдаёт Vite. */
const DIST_DIR = join(PROJECT_ROOT, 'webapp', 'dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1_000_000) throw new RuleError('too_large', 'Тело запроса больше 1 МБ.');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new RuleError('bad_body', 'Ожидался JSON-объект.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof RuleError) throw err;
    throw new RuleError('bad_json', 'Тело запроса не является корректным JSON.');
  }
}

function num(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isInteger(n) ? n : undefined;
}

/** Разбор путей вида /api/tasks/12/status. */
function route(pathname: string): { segments: string[] } {
  return { segments: pathname.split('/').filter(Boolean) };
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
): Promise<void> {
  const { segments } = route(url.pathname);
  const method = req.method ?? 'GET';
  // segments: ['api', 'tasks', id?, action?]
  const resource = segments[1];
  const id = num(segments[2]);
  const action = segments[3];

  if (resource === 'tree' && method === 'GET') {
    const root = num(url.searchParams.get('root'));
    return sendJson(res, 200, { tree: svc.getTree(root ?? null) });
  }

  if (resource === 'next' && method === 'GET') {
    const root = num(url.searchParams.get('root'));
    return sendJson(res, 200, { task: svc.nextTask(root ?? null) });
  }

  if (resource === 'tasks') {
    if (method === 'POST' && id === undefined) {
      const body = await readBody(req);
      return sendJson(res, 201, {
        task: svc.createTask({
          title: String(body.title ?? ''),
          parentId: num(body.parentId) ?? null,
          description: body.description === undefined ? undefined : String(body.description),
          acceptance: body.acceptance === undefined ? undefined : String(body.acceptance),
          size: svc.parseSize(body.size ?? null),
          beforeId: num(body.beforeId) ?? null,
        }),
      });
    }

    if (id !== undefined) {
      if (method === 'GET' && action === undefined) {
        const depth = num(url.searchParams.get('depth'));
        return sendJson(res, 200, { task: svc.getTask(id, depth ?? 2) });
      }

      if (method === 'PATCH' && action === undefined) {
        const body = await readBody(req);
        const patch: Parameters<typeof svc.updateTask>[1] = {};
        if (body.title !== undefined) patch.title = String(body.title);
        if (body.description !== undefined) patch.description = String(body.description);
        if (body.acceptance !== undefined) patch.acceptance = String(body.acceptance);
        if (body.size !== undefined) patch.size = svc.parseSize(body.size);
        return sendJson(res, 200, { task: svc.updateTask(id, patch) });
      }

      if (method === 'DELETE' && action === undefined) {
        return sendJson(res, 200, svc.deleteTask(id));
      }

      if (method === 'POST' && action === 'status') {
        const body = await readBody(req);
        return sendJson(res, 200, { task: svc.setStatus(id, body.status) });
      }

      if (method === 'POST' && action === 'move') {
        const body = await readBody(req);
        const target: { parentId?: number | null; beforeId?: number | null } = {};
        if ('parentId' in body) target.parentId = num(body.parentId) ?? null;
        if ('beforeId' in body) target.beforeId = num(body.beforeId) ?? null;
        return sendJson(res, 200, { task: svc.moveTask(id, target) });
      }

      if (method === 'POST' && action === 'subtasks') {
        const body = await readBody(req);
        const raw = Array.isArray(body.subtasks) ? body.subtasks : [];
        const items = raw.map((entry) => {
          const item = (entry ?? {}) as Record<string, unknown>;
          return {
            title: String(item.title ?? ''),
            description: item.description === undefined ? '' : String(item.description),
            acceptance: item.acceptance === undefined ? '' : String(item.acceptance),
            size: svc.parseSize(item.size ?? null),
          };
        });
        return sendJson(res, 201, { tasks: svc.createSubtasks(id, items) });
      }
    }
  }

  sendJson(res, 404, { error: { code: 'no_route', message: `Нет обработчика для ${method} ${url.pathname}` } });
}

async function handleStatic(res: ServerResponse, pathname: string): Promise<void> {
  const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
  const target = resolve(DIST_DIR, relative);

  // Запрошенный путь обязан остаться внутри dist: `..` в URL не должен
  // выводить за пределы каталога сборки.
  if (target !== DIST_DIR && !target.startsWith(DIST_DIR + sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Запрещено');
    return;
  }

  let body: Buffer;
  try {
    body = await readFile(target);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      existsSync(DIST_DIR)
        ? 'Не найдено'
        : 'Интерфейс не собран. Выполни «npm run build», либо запусти «npm run dev» для разработки.',
    );
    return;
  }

  res.writeHead(200, {
    'Content-Type': MIME[extname(target)] ?? 'application/octet-stream',
    // Файлы сборки содержат хеш в имени, поэтому кешируются надолго;
    // index.html — точка входа и должен перечитываться всегда.
    'Cache-Control': relative === 'index.html' ? 'no-store' : 'public, max-age=604800',
  });
  res.end(body);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);

  const work = url.pathname.startsWith('/api/')
    ? handleApi(req, res, url)
    : handleStatic(res, url.pathname);

  work.catch((err: unknown) => {
    if (res.headersSent) return res.end();
    if (err instanceof RuleError) {
      const status = err.code === 'not_found' ? 404 : 400;
      return sendJson(res, status, { error: { code: err.code, message: err.message } });
    }
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[task-tracker/web] ${message}\n`);
    return sendJson(res, 500, { error: { code: 'internal', message } });
  });
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`Трекер задач: http://${HOST}:${PORT}\nБД: ${resolveDbPath()}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  });
}

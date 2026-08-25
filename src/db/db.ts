/**
 * Открытие БД и миграции схемы.
 *
 * Используется встроенный в Node 24 модуль node:sqlite — никаких нативных
 * зависимостей и компиляции на Windows.
 *
 * В базу пишут ДВА независимых процесса: MCP-сервер (его поднимает Claude Code
 * по stdio) и веб-сервер (его запускает пользователь). Поэтому WAL + busy_timeout
 * обязательны — иначе второй писатель получает SQLITE_BUSY вместо ожидания.
 */

import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = resolve(HERE, '..', '..');

export function resolveDbPath(): string {
  const fromEnv = process.env.TASK_TRACKER_DB;
  return fromEnv && fromEnv.trim() ? resolve(fromEnv) : join(PROJECT_ROOT, 'data', 'tasks.db');
}

/** Версия схемы; поднимается вместе с добавлением новой миграции. */
const SCHEMA_VERSION = 1;

const MIGRATIONS: string[] = [
  // v1 — базовая схема
  `
  CREATE TABLE tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_id   INTEGER          REFERENCES tasks(id) ON DELETE CASCADE,
    title       TEXT    NOT NULL,
    description TEXT    NOT NULL DEFAULT '',
    acceptance  TEXT    NOT NULL DEFAULT '',
    status      TEXT    NOT NULL DEFAULT 'todo'
                CHECK (status IN ('todo','in_progress','done','blocked','cancelled')),
    size        TEXT             CHECK (size IS NULL OR size IN ('xs','s','m','l','xl')),
    -- REAL, а не INTEGER: вставка между соседями = среднее их значений,
    -- поэтому перетаскивание в UI не переписывает всю таблицу.
    sort_order  REAL    NOT NULL,
    created_at  TEXT    NOT NULL,
    updated_at  TEXT    NOT NULL,
    done_at     TEXT
  );
  CREATE INDEX idx_tasks_parent ON tasks(parent_id, sort_order);
  CREATE INDEX idx_tasks_status ON tasks(status);
  `,
];

let cached: DatabaseSync | null = null;

export function openDb(): DatabaseSync {
  if (cached) return cached;

  const path = resolveDbPath();
  mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');

  migrate(db);
  cached = db;
  return db;
}

/**
 * Закрывает соединение и сбрасывает кэш. Нужно при завершении процесса и в
 * тестах: путь к БД читается в openDb, поэтому смена TASK_TRACKER_DB вступает
 * в силу только после закрытия предыдущего соединения.
 */
export function closeDb(): void {
  if (!cached) return;
  cached.close();
  cached = null;
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  const current = row?.user_version ?? 0;

  if (current > SCHEMA_VERSION) {
    throw new Error(
      `База создана более новой версией трекера (схема ${current}, поддерживается ${SCHEMA_VERSION}). ` +
        `Обнови код или укажи другую базу через TASK_TRACKER_DB.`,
    );
  }
  if (current === SCHEMA_VERSION) return;

  // node:sqlite не даёт параметризовать PRAGMA, а значение здесь — наша
  // собственная константа, не пользовательский ввод.
  db.exec('BEGIN');
  try {
    for (let v = current; v < SCHEMA_VERSION; v++) {
      db.exec(MIGRATIONS[v]!);
    }
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Выполняет fn в транзакции; вложенные вызовы переиспользуют внешнюю. */
let txDepth = 0;
export function transact<T>(db: DatabaseSync, fn: () => T): T {
  if (txDepth > 0) return fn();

  db.exec('BEGIN IMMEDIATE');
  txDepth++;
  try {
    const result = fn();
    txDepth--;
    db.exec('COMMIT');
    return result;
  } catch (err) {
    txDepth--;
    db.exec('ROLLBACK');
    throw err;
  }
}

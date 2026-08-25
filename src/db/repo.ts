/**
 * Слой доступа к данным: только SQL и маппинг строк. Никаких доменных правил —
 * они живут в src/core/service.ts.
 */

import type { DatabaseSync } from 'node:sqlite';
import type { Size, Status, Task } from '../core/types.ts';

type Row = {
  id: number;
  parent_id: number | null;
  title: string;
  description: string;
  acceptance: string;
  status: string;
  size: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  done_at: string | null;
};

export type TaskWithDepth = Task & { depth: number };

const COLS = `id, parent_id, title, description, acceptance, status, size, sort_order, created_at, updated_at, done_at`;

/** Шаг между соседями при добавлении в конец: оставляет место для вставок между. */
const ORDER_STEP = 1024;

/**
 * Минимальный допустимый зазор между sort_order соседей. Дробление зазора
 * пополам съедает мантиссу double примерно за 50 вставок в одну точку —
 * при меньшем зазоре список пересчитывается заново.
 */
const MIN_GAP = 1e-6;

function toTask(row: Row): Task {
  return {
    id: row.id,
    parentId: row.parent_id,
    title: row.title,
    description: row.description,
    acceptance: row.acceptance,
    status: row.status as Status,
    size: row.size as Size | null,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    doneAt: row.done_at,
  };
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function getById(db: DatabaseSync, id: number): Task | null {
  const row = db.prepare(`SELECT ${COLS} FROM tasks WHERE id = ?`).get(id) as Row | undefined;
  return row ? toTask(row) : null;
}

export function getChildren(db: DatabaseSync, parentId: number | null): Task[] {
  const sql =
    parentId === null
      ? `SELECT ${COLS} FROM tasks WHERE parent_id IS NULL ORDER BY sort_order`
      : `SELECT ${COLS} FROM tasks WHERE parent_id = ? ORDER BY sort_order`;
  const stmt = db.prepare(sql);
  const rows = (parentId === null ? stmt.all() : stmt.all(parentId)) as Row[];
  return rows.map(toTask);
}

/**
 * Поддерево в порядке обхода в глубину.
 *
 * Порядок задаёт материализованный путь из sort_order предков, дополненный
 * нулями до фиксированной ширины — иначе строковое сравнение поставит «10»
 * перед «9». Значения sort_order всегда положительные, так что знак не мешает.
 */
export function getSubtree(db: DatabaseSync, rootId: number | null): TaskWithDepth[] {
  const anchor =
    rootId === null
      ? `SELECT id, 0 AS depth, printf('%020.4f', sort_order) AS path FROM tasks WHERE parent_id IS NULL`
      : `SELECT id, 0 AS depth, printf('%020.4f', sort_order) AS path FROM tasks WHERE id = ?`;

  const sql = `
    WITH RECURSIVE sub(id, depth, path) AS (
      ${anchor}
      UNION ALL
      SELECT c.id, sub.depth + 1, sub.path || '/' || printf('%020.4f', c.sort_order)
      FROM tasks c JOIN sub ON c.parent_id = sub.id
    )
    SELECT ${COLS.split(', ').map((c) => 't.' + c).join(', ')}, sub.depth AS depth
    FROM sub JOIN tasks t ON t.id = sub.id
    ORDER BY sub.path
  `;

  const stmt = db.prepare(sql);
  const rows = (rootId === null ? stmt.all() : stmt.all(rootId)) as (Row & { depth: number })[];
  return rows.map((r) => ({ ...toTask(r), depth: r.depth }));
}

/** Идентификаторы предков от ближайшего к корню. */
export function getAncestorIds(db: DatabaseSync, id: number): number[] {
  const sql = `
    WITH RECURSIVE up(id, parent_id, lvl) AS (
      SELECT id, parent_id, 0 FROM tasks WHERE id = ?
      UNION ALL
      SELECT t.id, t.parent_id, up.lvl + 1 FROM tasks t JOIN up ON t.id = up.parent_id
    )
    SELECT id FROM up WHERE lvl > 0 ORDER BY lvl
  `;
  return (db.prepare(sql).all(id) as { id: number }[]).map((r) => r.id);
}

export function countChildren(db: DatabaseSync, parentId: number): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM tasks WHERE parent_id = ? AND status <> 'cancelled'`)
    .get(parentId) as { n: number };
  return row.n;
}

// --- порядок среди соседей ---------------------------------------------------

export function orderAtEnd(db: DatabaseSync, parentId: number | null): number {
  const sql =
    parentId === null
      ? `SELECT MAX(sort_order) AS m FROM tasks WHERE parent_id IS NULL`
      : `SELECT MAX(sort_order) AS m FROM tasks WHERE parent_id = ?`;
  const stmt = db.prepare(sql);
  const row = (parentId === null ? stmt.get() : stmt.get(parentId)) as { m: number | null };
  return (row.m ?? 0) + ORDER_STEP;
}

/**
 * Значение sort_order для вставки перед beforeId. Если зазор с предыдущим
 * соседом исчерпан, соседи пересчитываются и значение берётся заново.
 */
export function orderBefore(db: DatabaseSync, parentId: number | null, beforeId: number): number {
  const target = getById(db, beforeId);
  if (!target) throw new Error(`Задача ${beforeId} не найдена`);

  const prevSql =
    parentId === null
      ? `SELECT MAX(sort_order) AS m FROM tasks WHERE parent_id IS NULL AND sort_order < ?`
      : `SELECT MAX(sort_order) AS m FROM tasks WHERE parent_id = ? AND sort_order < ?`;
  const prevStmt = db.prepare(prevSql);
  const prev = (
    parentId === null ? prevStmt.get(target.sortOrder) : prevStmt.get(parentId, target.sortOrder)
  ) as { m: number | null };

  const lo = prev.m ?? 0;
  const hi = target.sortOrder;

  if (hi - lo < MIN_GAP) {
    renormalize(db, parentId);
    return orderBefore(db, parentId, beforeId);
  }
  return (lo + hi) / 2;
}

/** Перенумеровывает соседей ровным шагом, сохраняя текущий порядок. */
export function renormalize(db: DatabaseSync, parentId: number | null): void {
  const siblings = getChildren(db, parentId);
  const upd = db.prepare(`UPDATE tasks SET sort_order = ? WHERE id = ?`);
  siblings.forEach((s, i) => upd.run((i + 1) * ORDER_STEP, s.id));
}

// --- запись ------------------------------------------------------------------

export function insert(
  db: DatabaseSync,
  data: {
    parentId: number | null;
    title: string;
    description: string;
    acceptance: string;
    status: Status;
    size: Size | null;
    sortOrder: number;
  },
): number {
  const ts = nowIso();
  const info = db
    .prepare(
      `INSERT INTO tasks (parent_id, title, description, acceptance, status, size, sort_order, created_at, updated_at, done_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      data.parentId,
      data.title,
      data.description,
      data.acceptance,
      data.status,
      data.size,
      data.sortOrder,
      ts,
      ts,
      data.status === 'done' ? ts : null,
    );
  return Number(info.lastInsertRowid);
}

export function updateFields(
  db: DatabaseSync,
  id: number,
  fields: Partial<Pick<Task, 'title' | 'description' | 'acceptance' | 'size'>>,
): void {
  const sets: string[] = [];
  const args: (string | number | null)[] = [];

  if (fields.title !== undefined) {
    sets.push('title = ?');
    args.push(fields.title);
  }
  if (fields.description !== undefined) {
    sets.push('description = ?');
    args.push(fields.description);
  }
  if (fields.acceptance !== undefined) {
    sets.push('acceptance = ?');
    args.push(fields.acceptance);
  }
  if (fields.size !== undefined) {
    sets.push('size = ?');
    args.push(fields.size);
  }
  if (sets.length === 0) return;

  sets.push('updated_at = ?');
  args.push(nowIso(), id);
  db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...args);
}

export function updateStatus(db: DatabaseSync, id: number, status: Status): void {
  const ts = nowIso();
  db.prepare(`UPDATE tasks SET status = ?, updated_at = ?, done_at = ? WHERE id = ?`).run(
    status,
    ts,
    status === 'done' ? ts : null,
    id,
  );
}

export function updateParentAndOrder(
  db: DatabaseSync,
  id: number,
  parentId: number | null,
  sortOrder: number,
): void {
  db.prepare(`UPDATE tasks SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?`).run(
    parentId,
    sortOrder,
    nowIso(),
    id,
  );
}

/** Удаляет задачу; подзадачи уходят каскадом по внешнему ключу. */
export function remove(db: DatabaseSync, id: number): void {
  db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
}

export function search(db: DatabaseSync, query: string, limit: number): Task[] {
  const like = `%${query.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
  const rows = db
    .prepare(
      `SELECT ${COLS} FROM tasks
       WHERE title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR acceptance LIKE ? ESCAPE '\\'
       ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(like, like, like, limit) as Row[];
  return rows.map(toTask);
}

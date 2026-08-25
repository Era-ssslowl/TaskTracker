/**
 * Доменные правила трекера. Единственная точка входа для MCP-сервера, веба и CLI.
 *
 * Три правила, которые определяют поведение всего остального:
 *
 *  1. Статус задачи с живыми подзадачами ВЫЧИСЛЯЕТСЯ из них и не ставится руками.
 *     Это защита от «закрыл эпик, а три подзадачи так и висят».
 *  2. Отмена — единственный статус, который спускается вниз каскадом.
 *  3. Крупный (l/xl) незакрытый лист помечается needsSplit. Это сигнал дробления,
 *     ради которого трекер и существует.
 */

import { openDb, transact } from '../db/db.ts';
import * as repo from '../db/repo.ts';
import type { TaskWithDepth } from '../db/repo.ts';
import {
  CLOSED,
  OVERSIZED,
  RuleError,
  SIZES,
  STATUSES,
  type CreateTaskInput,
  type ListFilter,
  type Size,
  type Status,
  type Task,
  type TaskNode,
  type TaskView,
  type UpdateTaskInput,
} from './types.ts';

// --- валидация ---------------------------------------------------------------

export function parseStatus(value: unknown): Status {
  if (typeof value === 'string' && (STATUSES as readonly string[]).includes(value)) {
    return value as Status;
  }
  throw new RuleError('bad_status', `Недопустимый статус "${String(value)}". Разрешены: ${STATUSES.join(', ')}.`);
}

export function parseSize(value: unknown): Size | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string' && (SIZES as readonly string[]).includes(value)) {
    return value as Size;
  }
  throw new RuleError('bad_size', `Недопустимая оценка "${String(value)}". Разрешены: ${SIZES.join(', ')}.`);
}

function requireTask(id: number): Task {
  const db = openDb();
  const task = repo.getById(db, id);
  if (!task) throw new RuleError('not_found', `Задача ${id} не найдена.`);
  return task;
}

// --- построение представлений ------------------------------------------------

/** Собирает вложенное дерево из строк, пришедших в порядке обхода в глубину. */
function buildForest(rows: TaskWithDepth[]): TaskNode[] {
  const roots: TaskNode[] = [];
  const stack: TaskNode[] = [];

  for (const row of rows) {
    const node: TaskNode = {
      ...row,
      childCount: 0,
      isLeaf: true,
      needsSplit: false,
      progress: { done: 0, total: 0 },
      children: [],
    };
    // Глубина строки задаёт, на сколько уровней подняться от предыдущей ветки.
    while (stack.length > row.depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else roots.push(node);
    stack.push(node);
  }

  for (const root of roots) decorate(root);
  return roots;
}

/** Досчитывает производные поля снизу вверх. */
function decorate(node: TaskNode): void {
  for (const child of node.children) decorate(child);

  const live = node.children.filter((c) => c.status !== 'cancelled');
  node.childCount = live.length;
  node.isLeaf = live.length === 0;

  const closed = (CLOSED as readonly string[]).includes(node.status);
  node.needsSplit = node.isLeaf && !closed && node.size !== null && OVERSIZED.includes(node.size);

  if (node.isLeaf) {
    // Отменённый лист не участвует в прогрессе — он не работа, а снятая работа.
    node.progress =
      node.status === 'cancelled'
        ? { done: 0, total: 0 }
        : { done: node.status === 'done' ? 1 : 0, total: 1 };
  } else {
    node.progress = live.reduce(
      (acc, c) => ({ done: acc.done + c.progress.done, total: acc.total + c.progress.total }),
      { done: 0, total: 0 },
    );
  }
}

function flatten(nodes: TaskNode[]): TaskNode[] {
  const out: TaskNode[] = [];
  const walk = (list: TaskNode[]): void => {
    for (const n of list) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

function toView(node: TaskNode): TaskView {
  const { children: _children, ...view } = node;
  return view;
}

// --- чтение ------------------------------------------------------------------

/** Всё дерево (rootId = null) или поддерево конкретной задачи. */
export function getTree(rootId: number | null = null, maxDepth?: number): TaskNode[] {
  const db = openDb();
  if (rootId !== null) requireTask(rootId);

  const forest = buildForest(repo.getSubtree(db, rootId));
  if (maxDepth === undefined) return forest;

  const prune = (nodes: TaskNode[], level: number): TaskNode[] =>
    nodes.map((n) => ({ ...n, children: level >= maxDepth ? [] : prune(n.children, level + 1) }));
  return prune(forest, 0);
}

export function getTask(id: number, maxDepth = 0): TaskNode {
  const tree = getTree(id, maxDepth);
  const node = tree[0];
  if (!node) throw new RuleError('not_found', `Задача ${id} не найдена.`);
  return node;
}

export function listTasks(filter: ListFilter = {}): TaskView[] {
  const rootId = filter.rootId ?? null;
  let items = flatten(getTree(rootId)).map(toView);

  if (filter.status?.length) {
    const set = new Set<string>(filter.status);
    items = items.filter((t) => set.has(t.status));
  }
  if (filter.size?.length) {
    const set = new Set<string>(filter.size);
    items = items.filter((t) => t.size !== null && set.has(t.size));
  }
  if (filter.leavesOnly) items = items.filter((t) => t.isLeaf);
  if (filter.needsSplitOnly) items = items.filter((t) => t.needsSplit);
  if (filter.search) {
    const q = filter.search.toLowerCase();
    items = items.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.acceptance.toLowerCase().includes(q),
    );
  }
  if (filter.limit !== undefined) items = items.slice(0, filter.limit);
  return items;
}

/**
 * Что делать дальше: сначала уже начатое, потом первое незанятое по порядку.
 * Заблокированное и закрытое пропускается.
 */
export function nextTask(rootId: number | null = null): TaskView | null {
  const leaves = flatten(getTree(rootId)).filter((n) => n.isLeaf);
  const started = leaves.find((n) => n.status === 'in_progress');
  if (started) return toView(started);
  const todo = leaves.find((n) => n.status === 'todo');
  return todo ? toView(todo) : null;
}

export function searchTasks(query: string, limit = 50): TaskView[] {
  const db = openDb();
  const hits = repo.search(db, query, limit);
  // Производные поля берём из общего дерева, чтобы не считать их по одной задаче.
  const byId = new Map(flatten(getTree(null)).map((n) => [n.id, n]));
  return hits.flatMap((h) => {
    const node = byId.get(h.id);
    return node ? [toView(node)] : [];
  });
}

// --- статусы -----------------------------------------------------------------

/**
 * Статус родителя как функция от детей. null — живых детей нет, значит задача
 * фактически лист и её статус остаётся за человеком.
 */
function deriveStatus(children: Task[]): Status | null {
  const live = children.filter((c) => c.status !== 'cancelled');
  if (live.length === 0) return null;
  if (live.every((c) => c.status === 'done')) return 'done';

  const unfinished = live.filter((c) => c.status !== 'done');
  if (unfinished.every((c) => c.status === 'blocked')) return 'blocked';
  // in_progress означает «работа начата», а не «что-то не так»: смесь todo и
  // blocked работой ещё не является.
  if (live.some((c) => c.status === 'in_progress' || c.status === 'done')) return 'in_progress';
  return 'todo';
}

/** Пересчитывает статусы предков после изменения ветки. */
function rollup(startParentId: number | null): void {
  const db = openDb();
  let cur = startParentId;
  const seen = new Set<number>();

  while (cur !== null && !seen.has(cur)) {
    seen.add(cur);
    const task = repo.getById(db, cur);
    if (!task) break;
    const derived = deriveStatus(repo.getChildren(db, cur));
    if (derived !== null && derived !== task.status) {
      repo.updateStatus(db, cur, derived);
    }
    cur = task.parentId;
  }
}

export function setStatus(id: number, statusInput: unknown): TaskView {
  const status = parseStatus(statusInput);
  const db = openDb();

  return transact(db, () => {
    const task = requireTask(id);
    const liveChildren = repo.countChildren(db, id);

    if (liveChildren > 0 && status !== 'cancelled') {
      throw new RuleError(
        'derived_status',
        `У задачи ${id} есть незакрытые подзадачи (${liveChildren}) — её статус вычисляется из них. ` +
          `Меняй статус подзадач, либо отмени задачу целиком (cancelled).`,
      );
    }

    if (status === 'cancelled') {
      // Отмена — единственный статус, идущий вниз. Уже выполненное не трогаем:
      // это факт истории, а не оставшаяся работа.
      for (const node of flatten(getTree(id))) {
        if (node.id !== id && node.status !== 'done' && node.status !== 'cancelled') {
          repo.updateStatus(db, node.id, 'cancelled');
        }
      }
    }

    repo.updateStatus(db, id, status);
    rollup(task.parentId);
    return toView(getTask(id));
  });
}

// --- запись ------------------------------------------------------------------

function normalizeTitle(title: unknown): string {
  const value = typeof title === 'string' ? title.trim() : '';
  if (!value) throw new RuleError('bad_title', 'Заголовок задачи не может быть пустым.');
  return value;
}

export function createTask(input: CreateTaskInput): TaskView {
  const db = openDb();

  return transact(db, () => {
    const parentId = input.parentId ?? null;
    if (parentId !== null) requireTask(parentId);

    const sortOrder =
      input.beforeId != null
        ? repo.orderBefore(db, parentId, input.beforeId)
        : repo.orderAtEnd(db, parentId);

    const id = repo.insert(db, {
      parentId,
      title: normalizeTitle(input.title),
      description: input.description ?? '',
      acceptance: input.acceptance ?? '',
      status: input.status ? parseStatus(input.status) : 'todo',
      size: parseSize(input.size),
      sortOrder,
    });

    rollup(parentId);
    return toView(getTask(id));
  });
}

/**
 * Разбить задачу на подзадачи одним вызовом — основная операция трекера.
 * Всё дробление идёт через неё, а не через createTask по одной.
 */
export function createSubtasks(
  parentId: number,
  items: { title: string; description?: string; acceptance?: string; size?: Size | null }[],
): TaskView[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new RuleError('empty_subtasks', 'Список подзадач пуст — нечего создавать.');
  }
  const db = openDb();

  return transact(db, () => {
    requireTask(parentId);
    const created = items.map((item) =>
      createTask({
        parentId,
        title: item.title,
        description: item.description ?? '',
        acceptance: item.acceptance ?? '',
        size: item.size ?? null,
      }),
    );
    // Родитель стал составным: его собственная оценка размера больше не
    // осмысленна и только мешала бы сигналу needsSplit.
    repo.updateFields(db, parentId, { size: null });
    rollup(parentId);
    return created.map((c) => toView(getTask(c.id)));
  });
}

export function updateTask(id: number, fields: UpdateTaskInput): TaskView {
  const db = openDb();

  return transact(db, () => {
    requireTask(id);
    const patch: UpdateTaskInput = {};
    if (fields.title !== undefined) patch.title = normalizeTitle(fields.title);
    if (fields.description !== undefined) patch.description = String(fields.description);
    if (fields.acceptance !== undefined) patch.acceptance = String(fields.acceptance);
    if (fields.size !== undefined) patch.size = parseSize(fields.size);

    repo.updateFields(db, id, patch);
    return toView(getTask(id));
  });
}

export function moveTask(
  id: number,
  target: { parentId?: number | null; beforeId?: number | null },
): TaskView {
  const db = openDb();

  return transact(db, () => {
    const task = requireTask(id);
    const newParentId = target.parentId === undefined ? task.parentId : target.parentId;

    if (newParentId === id) {
      throw new RuleError('cycle', 'Задача не может быть собственным родителем.');
    }
    if (newParentId !== null) {
      requireTask(newParentId);
      // Перенос внутрь собственного поддерева оторвал бы ветку от корня.
      const descendants = new Set(flatten(getTree(id)).map((n) => n.id));
      if (descendants.has(newParentId)) {
        throw new RuleError('cycle', `Нельзя перенести задачу ${id} внутрь её же подзадачи ${newParentId}.`);
      }
    }

    const sortOrder =
      target.beforeId != null
        ? repo.orderBefore(db, newParentId, target.beforeId)
        : repo.orderAtEnd(db, newParentId);

    repo.updateParentAndOrder(db, id, newParentId, sortOrder);

    rollup(task.parentId);
    rollup(newParentId);
    return toView(getTask(id));
  });
}

export function deleteTask(id: number): { deleted: number[] } {
  const db = openDb();

  return transact(db, () => {
    const task = requireTask(id);
    const ids = flatten(getTree(id)).map((n) => n.id);
    repo.remove(db, id); // подзадачи уходят каскадом по внешнему ключу
    rollup(task.parentId);
    return { deleted: ids };
  });
}

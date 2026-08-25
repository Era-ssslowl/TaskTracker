/**
 * Тесты перевода результата перетаскивания в запрос к API.
 *
 * Ant Design сообщает «бросили внутрь / до / после», а сервер понимает только
 * «встать перед задачей X». Перевод «после» — единственное место, где эти две
 * модели расходятся, поэтому проверяется отдельно.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveDrop } from '../webapp/src/dnd.ts';
import type { TaskNode } from '../webapp/src/types.ts';

function node(id: number, parentId: number | null, children: TaskNode[] = []): TaskNode {
  return {
    id,
    parentId,
    title: `#${id}`,
    description: '',
    acceptance: '',
    status: 'todo',
    size: null,
    sortOrder: id * 1024,
    createdAt: '',
    updatedAt: '',
    doneAt: null,
    childCount: children.length,
    isLeaf: children.length === 0,
    needsSplit: false,
    progress: { done: 0, total: children.length || 1 },
    children,
  };
}

/** Корень #1 с детьми #2, #3, #4; у #3 есть подзадача #5. */
function forest(): TaskNode[] {
  return [node(1, null, [node(2, 1), node(3, 1, [node(5, 3)]), node(4, 1)])];
}

test('бросок внутрь задачи делает её родителем', () => {
  assert.deepEqual(resolveDrop(forest(), 5, 2, 'into'), { parentId: 2 });
});

test('бросок перед задачей задаёт её как ориентир', () => {
  assert.deepEqual(resolveDrop(forest(), 4, 2, 'before'), { parentId: 1, beforeId: 2 });
});

test('бросок после задачи означает «перед следующим соседом»', () => {
  assert.deepEqual(resolveDrop(forest(), 5, 2, 'after'), { parentId: 1, beforeId: 3 });
});

test('бросок после последнего соседа переносит в конец списка', () => {
  // beforeId отсутствует — сервер трактует это как «в конец», а не «в начало».
  assert.deepEqual(resolveDrop(forest(), 5, 4, 'after'), { parentId: 1 });
});

test('перетаскиваемая задача не может быть собственным ориентиром', () => {
  // #3 бросают после #2, а #3 уже стоит следом: ориентиром должен стать #4,
  // иначе получилось бы «встать перед самой собой».
  assert.deepEqual(resolveDrop(forest(), 3, 2, 'after'), { parentId: 1, beforeId: 4 });
});

test('бросок на саму себя и на несуществующую задачу игнорируется', () => {
  assert.equal(resolveDrop(forest(), 3, 3, 'after'), null);
  assert.equal(resolveDrop(forest(), 3, 999, 'into'), null);
});

test('корневые задачи трактуются как соседи верхнего уровня', () => {
  const roots = [node(1, null), node(7, null), node(8, null)];
  assert.deepEqual(resolveDrop(roots, 8, 1, 'after'), { parentId: null, beforeId: 7 });
  assert.deepEqual(resolveDrop(roots, 1, 8, 'after'), { parentId: null });
});

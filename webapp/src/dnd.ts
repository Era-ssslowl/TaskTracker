import type { TaskNode } from './types.ts';

export function findById(forest: TaskNode[], id: number): TaskNode | null {
  for (const node of forest) {
    if (node.id === id) return node;
    const deeper = findById(node.children, id);
    if (deeper) return deeper;
  }
  return null;
}

function siblingsOf(forest: TaskNode[], node: TaskNode): TaskNode[] {
  if (node.parentId === null) return forest;
  return findById(forest, node.parentId)?.children ?? [];
}

export type DropPosition = 'into' | 'before' | 'after';
export type MoveTarget = { parentId?: number | null; beforeId?: number | null };

/**
 * Переводит результат перетаскивания в запрос к API.
 *
 * У сервера есть только «встать перед задачей X» — позиции «после» нет.
 * Поэтому «после X» выражается как «перед следующим соседом», а если X
 * последний — как перенос к родителю, что ставит задачу в конец списка.
 */
export function resolveDrop(
  forest: TaskNode[],
  dragId: number,
  dropId: number,
  position: DropPosition,
): MoveTarget | null {
  const target = findById(forest, dropId);
  if (!target || dragId === dropId) return null;

  if (position === 'into') return { parentId: target.id };

  if (position === 'before') return { parentId: target.parentId, beforeId: target.id };

  // Перетаскиваемую задачу исключаем: иначе «после X» могло бы означать
  // «перед самой собой», когда она уже стоит следом.
  const siblings = siblingsOf(forest, target).filter((s) => s.id !== dragId);
  const index = siblings.findIndex((s) => s.id === target.id);
  const next = index >= 0 ? siblings[index + 1] : undefined;

  return next ? { parentId: target.parentId, beforeId: next.id } : { parentId: target.parentId };
}

/**
 * Текстовый рендер дерева для MCP и CLI.
 *
 * Формат оптимизирован под чтение моделью: одна задача — одна строка, всё
 * существенное слева направо, без рамок и выравнивания по ширине. Описания и
 * критерии в дерево не попадают — только в карточку одной задачи.
 */

import type { Status, TaskNode, TaskView } from './types.ts';

const GLYPH: Record<Status, string> = {
  todo: '[ ]',
  in_progress: '[~]',
  done: '[x]',
  blocked: '[!]',
  cancelled: '[-]',
};

function line(node: TaskNode, indent: string): string {
  const parts = [`${indent}${GLYPH[node.status]} #${node.id} ${node.title}`];

  if (!node.isLeaf) parts.push(`(${node.progress.done}/${node.progress.total})`);
  if (node.size) parts.push(node.size.toUpperCase());
  if (node.needsSplit) parts.push('<= КРУПНАЯ, ПОРА ДРОБИТЬ');

  return parts.join('  ');
}

export function renderTree(nodes: TaskNode[], indent = ''): string {
  return nodes
    .map((n) => {
      const self = line(n, indent);
      const kids = n.children.length ? '\n' + renderTree(n.children, indent + '  ') : '';
      return self + kids;
    })
    .join('\n');
}

export function renderList(items: TaskView[]): string {
  if (items.length === 0) return 'Ничего не найдено.';
  return items
    .map((t) => {
      const parts = [`${GLYPH[t.status]} #${t.id} ${t.title}`];
      if (!t.isLeaf) parts.push(`(${t.progress.done}/${t.progress.total})`);
      if (t.size) parts.push(t.size.toUpperCase());
      if (t.needsSplit) parts.push('<= КРУПНАЯ, ПОРА ДРОБИТЬ');
      return parts.join('  ');
    })
    .join('\n');
}

/** Подробная карточка одной задачи — с описанием и критериями готовности. */
export function renderTask(node: TaskNode): string {
  const rows: string[] = [
    `#${node.id} ${node.title}`,
    `Статус:   ${node.status}${node.isLeaf ? '' : ' (вычислен из подзадач)'}`,
  ];

  if (node.size) rows.push(`Оценка:   ${node.size.toUpperCase()}`);
  if (!node.isLeaf) rows.push(`Прогресс: ${node.progress.done}/${node.progress.total} листьев готово`);
  if (node.parentId !== null) rows.push(`Родитель: #${node.parentId}`);
  if (node.description) rows.push('', 'Описание:', node.description);
  if (node.acceptance) rows.push('', 'Критерии готовности:', node.acceptance);
  if (node.needsSplit) {
    rows.push('', 'Задача помечена как крупная и не имеет подзадач — её стоит раздробить (create_subtasks).');
  }
  if (node.children.length) rows.push('', 'Подзадачи:', renderTree(node.children, '  '));

  return rows.join('\n');
}

export function renderView(task: TaskView): string {
  const parts = [`${GLYPH[task.status]} #${task.id} ${task.title}`];
  if (task.size) parts.push(task.size.toUpperCase());
  if (task.needsSplit) parts.push('<= КРУПНАЯ, ПОРА ДРОБИТЬ');
  return parts.join('  ');
}

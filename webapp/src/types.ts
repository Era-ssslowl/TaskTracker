/** Зеркало доменных типов сервера (src/core/types.ts). */

export const STATUSES = ['todo', 'in_progress', 'done', 'blocked', 'cancelled'] as const;
export type Status = (typeof STATUSES)[number];

export const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;
export type Size = (typeof SIZES)[number];

export type TaskNode = {
  id: number;
  parentId: number | null;
  title: string;
  description: string;
  acceptance: string;
  status: Status;
  size: Size | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
  childCount: number;
  isLeaf: boolean;
  needsSplit: boolean;
  progress: { done: number; total: number };
  children: TaskNode[];
};

export const STATUS_LABEL: Record<Status, string> = {
  todo: 'Не начата',
  in_progress: 'В работе',
  done: 'Готово',
  blocked: 'Заблокирована',
  cancelled: 'Отменена',
};

/** Цвета из палитры antd — чтобы теги совпадали с темой, включая тёмную. */
export const STATUS_COLOR: Record<Status, string> = {
  todo: 'default',
  in_progress: 'processing',
  done: 'success',
  blocked: 'error',
  cancelled: 'default',
};

export const SIZE_LABEL: Record<Size, string> = {
  xs: 'XS — меньше получаса',
  s: 'S — до пары часов',
  m: 'M — рабочий день',
  l: 'L — несколько дней, стоит раздробить',
  xl: 'XL — неделя и больше, обязательно раздробить',
};

export const CLOSED_STATUSES: readonly Status[] = ['done', 'cancelled'];

export function isClosed(status: Status): boolean {
  return CLOSED_STATUSES.includes(status);
}

/** Все задачи поддерева в порядке обхода. */
export function flatten(nodes: TaskNode[]): TaskNode[] {
  const out: TaskNode[] = [];
  const walk = (list: TaskNode[]): void => {
    for (const node of list) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/** Путь от корня до задачи включительно — для хлебных крошек. */
export function pathTo(forest: TaskNode[], id: number): TaskNode[] {
  const walk = (nodes: TaskNode[], trail: TaskNode[]): TaskNode[] | null => {
    for (const node of nodes) {
      const next = [...trail, node];
      if (node.id === id) return next;
      const deeper = walk(node.children, next);
      if (deeper) return deeper;
    }
    return null;
  };
  return walk(forest, []) ?? [];
}

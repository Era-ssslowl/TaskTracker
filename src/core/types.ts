/**
 * Доменные типы трекера.
 *
 * Синтаксис намеренно ограничен «стираемым» (erasable) TypeScript: никаких enum
 * и namespace, только union-типы и const-объекты. Node 24 исполняет .ts напрямую
 * через type-stripping, поэтому сборки нет — но и конструкций, требующих
 * кодогенерации, быть не должно.
 */

export const STATUSES = ['todo', 'in_progress', 'done', 'blocked', 'cancelled'] as const;
export type Status = (typeof STATUSES)[number];

export const SIZES = ['xs', 's', 'm', 'l', 'xl'] as const;
export type Size = (typeof SIZES)[number];

/** Размеры, при которых лист считается слишком крупным и просит дробления. */
export const OVERSIZED: readonly Size[] = ['l', 'xl'];

/** Статусы, при которых задача больше не требует работы. */
export const CLOSED: readonly Status[] = ['done', 'cancelled'];

export type Task = {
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
};

/** Задача вместе с вычисляемыми признаками — то, что отдаётся наружу. */
export type TaskView = Task & {
  /** Количество прямых подзадач без учёта отменённых. */
  childCount: number;
  /** Нет живых подзадач — значит работу делают именно здесь. */
  isLeaf: boolean;
  /**
   * Лист, помеченный как крупный (l/xl) и ещё не закрытый.
   * Основной сигнал «пора дробить» — ради него всё и затевалось.
   */
  needsSplit: boolean;
  /** Готово / всего в поддереве, считая только листья. */
  progress: { done: number; total: number };
};

export type TaskNode = TaskView & { children: TaskNode[] };

export type CreateTaskInput = {
  parentId?: number | null;
  title: string;
  description?: string;
  acceptance?: string;
  size?: Size | null;
  status?: Status;
  /** Вставить перед этой задачей среди соседей; иначе — в конец списка. */
  beforeId?: number | null;
};

export type UpdateTaskInput = {
  title?: string;
  description?: string;
  acceptance?: string;
  size?: Size | null;
};

export type ListFilter = {
  rootId?: number | null;
  status?: Status[];
  size?: Size[];
  leavesOnly?: boolean;
  needsSplitOnly?: boolean;
  search?: string;
  limit?: number;
};

/** Ошибка нарушения доменного правила: наружу уходит текстом, без стека. */
export class RuleError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
  }
}

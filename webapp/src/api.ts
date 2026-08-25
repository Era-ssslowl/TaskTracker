import type { Size, Status, TaskNode } from './types.ts';

/** Ошибка доменного правила с сервера: показывается пользователю как есть. */
export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string } }).error;
    throw new ApiError(error?.code ?? 'http_error', error?.message ?? `Ошибка ${res.status}`);
  }
  return data as T;
}

export const api = {
  tree: () => request<{ tree: TaskNode[] }>('GET', '/api/tree').then((r) => r.tree),

  next: () => request<{ task: TaskNode | null }>('GET', '/api/next').then((r) => r.task),

  create: (input: { title: string; parentId?: number | null; size?: Size | null; beforeId?: number | null }) =>
    request<{ task: TaskNode }>('POST', '/api/tasks', input).then((r) => r.task),

  createSubtasks: (parentId: number, subtasks: { title: string; size?: Size | null }[]) =>
    request<{ tasks: TaskNode[] }>('POST', `/api/tasks/${parentId}/subtasks`, { subtasks }).then((r) => r.tasks),

  update: (
    id: number,
    patch: { title?: string; description?: string; acceptance?: string; size?: Size | null },
  ) => request<{ task: TaskNode }>('PATCH', `/api/tasks/${id}`, patch).then((r) => r.task),

  setStatus: (id: number, status: Status) =>
    request<{ task: TaskNode }>('POST', `/api/tasks/${id}/status`, { status }).then((r) => r.task),

  move: (id: number, target: { parentId?: number | null; beforeId?: number | null }) =>
    request<{ task: TaskNode }>('POST', `/api/tasks/${id}/move`, target).then((r) => r.task),

  remove: (id: number) => request<{ deleted: number[] }>('DELETE', `/api/tasks/${id}`).then((r) => r.deleted),
};

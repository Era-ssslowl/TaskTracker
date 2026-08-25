/**
 * MCP-сервер трекера (транспорт stdio).
 *
 * ВАЖНО: stdout занят протоколом MCP. Любая диагностика — только в stderr,
 * иначе клиент получит мусор вместо JSON-RPC и соединение развалится.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

import * as svc from '../core/service.ts';
import { renderList, renderTask, renderTree, renderView } from '../core/format.ts';
import { RuleError } from '../core/types.ts';
import { resolveDbPath } from '../db/db.ts';

type ToolResult = {
  content: { type: 'text'; text: string }[];
  isError?: boolean;
};

function ok(text: string): ToolResult {
  return { content: [{ type: 'text', text: text || '(пусто)' }] };
}

/**
 * Нарушение доменного правила — это не сбой сервера, а сообщение вызывающему.
 * Возвращаем его текстом с isError, чтобы модель могла исправиться сама.
 */
function guard(fn: () => string): ToolResult {
  try {
    return ok(fn());
  } catch (err) {
    if (err instanceof RuleError) {
      return { content: [{ type: 'text', text: `Правило нарушено (${err.code}): ${err.message}` }], isError: true };
    }
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[task-tracker] ${message}\n`);
    return { content: [{ type: 'text', text: `Ошибка: ${message}` }], isError: true };
  }
}

const SIZE = z.enum(['xs', 's', 'm', 'l', 'xl']);
const STATUS = z.enum(['todo', 'in_progress', 'done', 'blocked', 'cancelled']);

const server = new McpServer({ name: 'task-tracker', version: '0.1.0' });

// --- чтение ------------------------------------------------------------------

server.registerTool(
  'list_tree',
  {
    title: 'Дерево задач',
    description:
      'Показать дерево задач целиком или поддерево одной задачи. Начинай с этого инструмента, ' +
      'чтобы понять текущее состояние работ. Задачи, помеченные «ПОРА ДРОБИТЬ», — крупные листья, ' +
      'которые следует разбить через create_subtasks.',
    inputSchema: {
      root_id: z.number().int().optional().describe('Корень поддерева; без него — все проекты'),
      max_depth: z.number().int().min(0).optional().describe('Ограничение глубины вывода'),
    },
    annotations: { readOnlyHint: true },
  },
  ({ root_id, max_depth }) =>
    guard(() => {
      const tree = svc.getTree(root_id ?? null, max_depth);
      return tree.length ? renderTree(tree) : 'Задач пока нет. Создай первую через create_task.';
    }),
);

server.registerTool(
  'get_task',
  {
    title: 'Карточка задачи',
    description: 'Полные данные одной задачи: описание, критерии готовности, прогресс и подзадачи.',
    inputSchema: {
      id: z.number().int(),
      depth: z.number().int().min(0).max(10).optional().describe('Сколько уровней подзадач показать (по умолчанию 2)'),
    },
    annotations: { readOnlyHint: true },
  },
  ({ id, depth }) => guard(() => renderTask(svc.getTask(id, depth ?? 2))),
);

server.registerTool(
  'next_task',
  {
    title: 'Что делать дальше',
    description:
      'Вернуть следующую задачу в работу: сначала уже начатую, иначе первый незанятый лист по порядку. ' +
      'Заблокированные, отменённые и выполненные пропускаются.',
    inputSchema: {
      root_id: z.number().int().optional().describe('Искать только внутри этого проекта/задачи'),
    },
    annotations: { readOnlyHint: true },
  },
  ({ root_id }) =>
    guard(() => {
      const task = svc.nextTask(root_id ?? null);
      if (!task) return 'Свободных задач нет — всё закрыто или заблокировано.';
      return renderTask(svc.getTask(task.id, 0));
    }),
);

server.registerTool(
  'list_tasks',
  {
    title: 'Плоский список с фильтрами',
    description:
      'Плоский список задач с фильтрами. Частые сценарии: needs_split_only — что пора раздробить; ' +
      'leaves_only + status=todo — очередь конкретной работы.',
    inputSchema: {
      root_id: z.number().int().optional(),
      status: z.array(STATUS).optional(),
      size: z.array(SIZE).optional(),
      leaves_only: z.boolean().optional().describe('Только задачи без подзадач'),
      needs_split_only: z.boolean().optional().describe('Только крупные незакрытые листья'),
      search: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(),
    },
    annotations: { readOnlyHint: true },
  },
  (args) =>
    guard(() =>
      renderList(
        svc.listTasks({
          rootId: args.root_id ?? null,
          status: args.status,
          size: args.size,
          leavesOnly: args.leaves_only,
          needsSplitOnly: args.needs_split_only,
          search: args.search,
          limit: args.limit,
        }),
      ),
    ),
);

server.registerTool(
  'search_tasks',
  {
    title: 'Поиск по тексту',
    description: 'Поиск по заголовку, описанию и критериям готовности.',
    inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(200).optional() },
    annotations: { readOnlyHint: true },
  },
  ({ query, limit }) => guard(() => renderList(svc.searchTasks(query, limit ?? 50))),
);

// --- запись ------------------------------------------------------------------

server.registerTool(
  'create_task',
  {
    title: 'Создать задачу',
    description:
      'Создать одну задачу. Без parent_id получится корневая задача — она играет роль проекта. ' +
      'Для разбиения существующей задачи используй create_subtasks, а не несколько вызовов этого инструмента.',
    inputSchema: {
      title: z.string().min(1),
      parent_id: z.number().int().optional(),
      description: z.string().optional(),
      acceptance: z.string().optional().describe('Критерии готовности: по чему поймём, что задача закрыта'),
      size: SIZE.optional().describe('Оценка объёма; l и xl помечаются как требующие дробления'),
      before_id: z.number().int().optional().describe('Вставить перед этой задачей среди соседей'),
    },
  },
  (args) =>
    guard(() => {
      const task = svc.createTask({
        title: args.title,
        parentId: args.parent_id ?? null,
        description: args.description,
        acceptance: args.acceptance,
        size: args.size ?? null,
        beforeId: args.before_id ?? null,
      });
      return `Создано: ${renderView(task)}`;
    }),
);

server.registerTool(
  'create_subtasks',
  {
    title: 'Раздробить задачу на подзадачи',
    description:
      'Разбить задачу на несколько подзадач одним вызовом — основной инструмент дробления. ' +
      'Каждая подзадача должна быть самостоятельным законченным шагом; если шаг всё ещё крупный, ' +
      'пометь его size=l/xl, и трекер напомнит раздробить его дальше. ' +
      'Собственная оценка размера родителя при этом снимается: он стал составным.',
    inputSchema: {
      parent_id: z.number().int(),
      subtasks: z
        .array(
          z.object({
            title: z.string().min(1),
            description: z.string().optional(),
            acceptance: z.string().optional(),
            size: SIZE.optional(),
          }),
        )
        .min(1)
        .describe('Подзадачи в порядке выполнения'),
    },
  },
  ({ parent_id, subtasks }) =>
    guard(() => {
      svc.createSubtasks(
        parent_id,
        subtasks.map((s) => ({
          title: s.title,
          description: s.description ?? '',
          acceptance: s.acceptance ?? '',
          size: s.size ?? null,
        })),
      );
      return `Задача #${parent_id} раздроблена:\n${renderTree(svc.getTree(parent_id))}`;
    }),
);

server.registerTool(
  'update_task',
  {
    title: 'Изменить поля задачи',
    description:
      'Изменить заголовок, описание, критерии готовности или оценку. Статус меняется отдельно — через set_status. ' +
      'Чтобы снять оценку, передай size = null.',
    inputSchema: {
      id: z.number().int(),
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      acceptance: z.string().optional(),
      size: SIZE.nullable().optional(),
    },
  },
  (args) =>
    guard(() => {
      const patch: Parameters<typeof svc.updateTask>[1] = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.description !== undefined) patch.description = args.description;
      if (args.acceptance !== undefined) patch.acceptance = args.acceptance;
      if (args.size !== undefined) patch.size = args.size;
      return `Обновлено: ${renderView(svc.updateTask(args.id, patch))}`;
    }),
);

server.registerTool(
  'set_status',
  {
    title: 'Сменить статус',
    description:
      'Сменить статус задачи. Статус задачи с незакрытыми подзадачами вычисляется из них и вручную не ставится — ' +
      'меняй статус подзадач. Исключение — cancelled: отмена спускается на всё поддерево, кроме уже выполненного.',
    inputSchema: { id: z.number().int(), status: STATUS },
  },
  ({ id, status }) =>
    guard(() => {
      svc.setStatus(id, status);
      const node = svc.getTask(id, 1);
      const parent = node.parentId !== null ? `\nРодитель #${node.parentId}: ${renderView(svc.getTask(node.parentId, 0))}` : '';
      return `${renderView(node)}${parent}`;
    }),
);

server.registerTool(
  'move_task',
  {
    title: 'Переместить задачу',
    description:
      'Сменить родителя задачи и/или её позицию среди соседей. Без before_id задача встаёт в конец списка. ' +
      'Перенос внутрь собственного поддерева запрещён.',
    inputSchema: {
      id: z.number().int(),
      parent_id: z.number().int().nullable().optional().describe('null — сделать корневой задачей'),
      before_id: z.number().int().optional().describe('Встать перед этой задачей'),
    },
  },
  (args) =>
    guard(() => {
      const target: { parentId?: number | null; beforeId?: number | null } = {};
      if (args.parent_id !== undefined) target.parentId = args.parent_id;
      if (args.before_id !== undefined) target.beforeId = args.before_id;
      return `Перемещено: ${renderView(svc.moveTask(args.id, target))}`;
    }),
);

server.registerTool(
  'delete_task',
  {
    title: 'Удалить задачу',
    description:
      'Безвозвратно удалить задачу вместе со всем поддеревом. Требует confirm=true. ' +
      'Если работа просто не нужна — предпочитай set_status cancelled, это сохраняет историю.',
    inputSchema: {
      id: z.number().int(),
      confirm: z.literal(true).describe('Обязательное подтверждение: удаление необратимо'),
    },
    annotations: { destructiveHint: true },
  },
  ({ id }) =>
    guard(() => {
      const { deleted } = svc.deleteTask(id);
      return `Удалено задач: ${deleted.length} (id: ${deleted.join(', ')}).`;
    }),
);

// --- запуск ------------------------------------------------------------------

process.stderr.write(`[task-tracker] БД: ${resolveDbPath()}\n`);

const transport = new StdioServerTransport();
await server.connect(transport);

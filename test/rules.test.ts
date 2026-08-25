/**
 * Тесты доменных правил трекера.
 *
 * Каждый тест работает на своей временной БД. Пересоздать модуль service
 * динамическим импортом недостаточно: он статически зависит от db.ts, и
 * соединение осталось бы от предыдущей базы. Поэтому изоляция строится на
 * closeDb() — соединение закрывается, путь меняется, openDb открывает новое.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as svc from '../src/core/service.ts';
import { closeDb } from '../src/db/db.ts';

/**
 * Проверка по коду правила, а не по тексту: сообщения на русском и могут
 * меняться, а instanceof RuleError здесь не годится — динамический импорт с
 * разными query-параметрами даёт разные экземпляры класса.
 */
function rule(code: string) {
  return (err: unknown): boolean => (err as { code?: string })?.code === code;
}

/** Чистая БД для очередного теста. */
function freshService(): typeof svc {
  closeDb();
  const dir = mkdtempSync(join(tmpdir(), 'tt-test-'));
  process.env.TASK_TRACKER_DB = join(dir, 'tasks.db');
  return svc;
}

test('статус родителя вычисляется из подзадач и не ставится руками', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Импорт данных' });
  const [a, b] = svc.createSubtasks(root.id, [{ title: 'Парсер' }, { title: 'Валидация' }]);

  assert.equal(svc.getTask(root.id).status, 'todo');

  assert.throws(() => svc.setStatus(root.id, 'done'), rule('derived_status'));

  svc.setStatus(a!.id, 'in_progress');
  assert.equal(svc.getTask(root.id).status, 'in_progress');

  svc.setStatus(a!.id, 'done');
  svc.setStatus(b!.id, 'done');
  assert.equal(svc.getTask(root.id).status, 'done');
  assert.ok(svc.getTask(root.id).doneAt);
});

test('смесь todo и blocked не считается начатой работой', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Релиз' });
  const [a, b] = svc.createSubtasks(root.id, [{ title: 'Ждём доступы' }, { title: 'Готовим скрипт' }]);

  svc.setStatus(a!.id, 'blocked');
  assert.equal(svc.getTask(root.id).status, 'todo');

  svc.setStatus(b!.id, 'blocked');
  assert.equal(svc.getTask(root.id).status, 'blocked');
});

test('пересчёт статуса поднимается через несколько уровней', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Проект' });
  const [mid] = svc.createSubtasks(root.id, [{ title: 'Этап' }]);
  const [leaf] = svc.createSubtasks(mid!.id, [{ title: 'Шаг' }]);

  svc.setStatus(leaf!.id, 'done');
  assert.equal(svc.getTask(mid!.id).status, 'done');
  assert.equal(svc.getTask(root.id).status, 'done');
});

test('отмена спускается на поддерево, но не трогает выполненное', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Фича' });
  const [a, b] = svc.createSubtasks(root.id, [{ title: 'Сделано' }, { title: 'Не начато' }]);
  svc.setStatus(a!.id, 'done');

  svc.setStatus(root.id, 'cancelled');

  assert.equal(svc.getTask(a!.id).status, 'done', 'выполненное остаётся фактом истории');
  assert.equal(svc.getTask(b!.id).status, 'cancelled');
  assert.equal(svc.getTask(root.id).status, 'cancelled');
});

test('крупный лист помечается как требующий дробления, составной — нет', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Миграция', size: 'xl' });
  assert.equal(svc.getTask(root.id).needsSplit, true);

  svc.createSubtasks(root.id, [{ title: 'Схема', size: 'l' }, { title: 'Данные', size: 's' }]);

  const tree = svc.getTask(root.id, 1);
  assert.equal(tree.needsSplit, false, 'у составной задачи сигнал снимается');
  assert.equal(tree.size, null, 'и собственная оценка тоже');
  assert.equal(svc.listTasks({ needsSplitOnly: true }).length, 1, 'остаётся только крупный лист');
});

test('отменённые подзадачи не участвуют в прогрессе', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Спринт' });
  const [a, b, c] = svc.createSubtasks(root.id, [{ title: 'A' }, { title: 'B' }, { title: 'C' }]);

  svc.setStatus(a!.id, 'done');
  svc.setStatus(c!.id, 'cancelled');

  const view = svc.getTask(root.id);
  assert.deepEqual(view.progress, { done: 1, total: 2 });

  svc.setStatus(b!.id, 'done');
  assert.equal(svc.getTask(root.id).status, 'done', 'отменённая не мешает закрыть родителя');
});

test('next_task предпочитает начатое, затем первое по порядку', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Работа' });
  const [a, b] = svc.createSubtasks(root.id, [{ title: 'Первая' }, { title: 'Вторая' }]);

  assert.equal(svc.nextTask()?.id, a!.id);

  svc.setStatus(b!.id, 'in_progress');
  assert.equal(svc.nextTask()?.id, b!.id, 'начатое важнее порядка');

  svc.setStatus(b!.id, 'done');
  svc.setStatus(a!.id, 'blocked');
  assert.equal(svc.nextTask(), null, 'заблокированное не предлагается');
});

test('before_id задаёт порядок, а перенос в собственное поддерево запрещён', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Корень' });
  const [a, b] = svc.createSubtasks(root.id, [{ title: 'A' }, { title: 'B' }]);
  const c = svc.createTask({ title: 'C', parentId: root.id, beforeId: a!.id });

  assert.deepEqual(
    svc.getTask(root.id, 1).children.map((n) => n.title),
    ['C', 'A', 'B'],
  );

  assert.throws(() => svc.moveTask(root.id, { parentId: a!.id }), rule('cycle'));

  svc.moveTask(c!.id, { parentId: b!.id });
  assert.equal(svc.getTask(c.id).parentId, b!.id);
});

test('удаление уносит всё поддерево и пересчитывает родителя', async () => {
  const svc = freshService();
  const root = svc.createTask({ title: 'Корень' });
  const [a, b] = svc.createSubtasks(root.id, [{ title: 'A' }, { title: 'B' }]);
  svc.createSubtasks(a!.id, [{ title: 'A1' }, { title: 'A2' }]);
  svc.setStatus(b!.id, 'done');

  const { deleted } = svc.deleteTask(a!.id);
  assert.equal(deleted.length, 3, 'задача плюс две подзадачи');
  assert.equal(svc.getTask(root.id).status, 'done', 'остался только выполненный B');
});

test('пустой заголовок и неизвестный статус отклоняются', async () => {
  const svc = freshService();
  assert.throws(() => svc.createTask({ title: '   ' }), rule('bad_title'));
  const t = svc.createTask({ title: 'Ок' });
  assert.throws(() => svc.setStatus(t.id, 'wip'), rule('bad_status'));
  assert.throws(() => svc.getTask(9999), rule('not_found'));
});

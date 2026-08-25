import { Alert, Breadcrumb, Button, Card, Divider, Flex, Popconfirm, Progress, Space, Tooltip, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined, ScissorOutlined } from '@ant-design/icons';
import { flatten, isClosed, type Size, type Status, type TaskNode } from '../types.ts';
import { SizeSelect, StatusSelect } from './Controls.tsx';
import { SubtaskTree } from './SubtaskTree.tsx';
import type { MoveTarget } from '../dnd.ts';

const DATE_FMT = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

function formatDate(iso: string | null): string {
  return iso ? DATE_FMT.format(new Date(iso)) : '—';
}

export function TaskDetail({
  task,
  path,
  onSelect,
  onPatch,
  onStatus,
  onMove,
  onSplit,
  onDelete,
}: {
  task: TaskNode;
  path: TaskNode[];
  onSelect: (id: number) => void;
  onPatch: (id: number, patch: { title?: string; description?: string; acceptance?: string; size?: Size | null }) => void;
  onStatus: (id: number, status: Status) => void;
  onMove: (id: number, target: MoveTarget) => void;
  onSplit: () => void;
  onDelete: () => void;
}) {
  const { done, total } = task.progress;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  const subtaskCount = flatten(task.children).length;

  return (
    <Flex vertical gap={12} style={{ padding: 16, maxWidth: 1080 }}>
      {path.length > 1 && (
        <Breadcrumb
          items={path.map((node, index) => ({
            title:
              index === path.length - 1 ? (
                node.title
              ) : (
                <a
                  onClick={(e) => {
                    e.preventDefault();
                    onSelect(node.id);
                  }}
                >
                  {node.title}
                </a>
              ),
          }))}
        />
      )}

      <Card>
        <Flex align="flex-start" gap={12} justify="space-between">
          <Typography.Title
            level={4}
            className="tt-detail-title"
            delete={isClosed(task.status)}
            editable={{
              onChange: (value) => {
                const next = value.trim();
                if (next && next !== task.title) onPatch(task.id, { title: next });
              },
              tooltip: 'Переименовать',
              triggerType: ['text', 'icon'],
            }}
          >
            {task.title}
          </Typography.Title>

          <Popconfirm
            title="Удалить задачу?"
            description={
              subtaskCount > 0
                ? `Вместе с ней удалятся подзадачи (${subtaskCount}). Отменить будет нельзя.`
                : 'Отменить это будет нельзя.'
            }
            okText="Удалить"
            okButtonProps={{ danger: true }}
            cancelText="Отмена"
            onConfirm={onDelete}
          >
            <Tooltip title="Если работа просто не нужна — лучше поставить статус «Отменена», это сохранит историю">
              <Button danger type="text" icon={<DeleteOutlined />} />
            </Tooltip>
          </Popconfirm>
        </Flex>

        <Space size={12} wrap style={{ marginTop: 12 }}>
          <StatusSelect value={task.status} isLeaf={task.isLeaf} onChange={(s) => onStatus(task.id, s)} />
          <SizeSelect value={task.size} isLeaf={task.isLeaf} onChange={(size) => onPatch(task.id, { size })} />
          {!task.isLeaf && (
            <Flex align="center" gap={8} style={{ minWidth: 190 }}>
              <Progress
                percent={percent}
                size="small"
                status={percent === 100 ? 'success' : 'normal'}
                style={{ margin: 0, width: 130 }}
              />
              <Typography.Text type="secondary" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {done}/{total}
              </Typography.Text>
            </Flex>
          )}
        </Space>

        {task.needsSplit && (
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message="Задача крупная и не раздроблена"
            description="Оценка L или XL без подзадач — работу стоит разбить на самостоятельные шаги."
            action={
              <Button size="small" type="primary" icon={<ScissorOutlined />} onClick={onSplit}>
                Раздробить
              </Button>
            }
          />
        )}

        <Divider style={{ margin: '16px 0 12px' }} />

        <Section
          label="Описание"
          value={task.description}
          placeholder="Добавить описание"
          onChange={(description) => onPatch(task.id, { description })}
        />

        <Section
          label="Критерии готовности"
          hint="По чему поймём, что задача закрыта"
          value={task.acceptance}
          placeholder="Добавить критерии"
          onChange={(acceptance) => onPatch(task.id, { acceptance })}
        />

        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Создана {formatDate(task.createdAt)} · изменена {formatDate(task.updatedAt)}
          {task.doneAt ? ` · закрыта ${formatDate(task.doneAt)}` : ''}
        </Typography.Text>
      </Card>

      <Card
        title={`Подзадачи${subtaskCount > 0 ? ` · ${subtaskCount}` : ''}`}
        extra={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={onSplit}>
            Добавить подзадачи
          </Button>
        }
      >
        <SubtaskTree
          nodes={task.children}
          selectedId={null}
          onSelect={onSelect}
          onToggleDone={onStatus}
          onMove={onMove}
        />
      </Card>
    </Flex>
  );
}

function Section({
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <div style={{ marginBottom: 16 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {label}
        {hint ? ` — ${hint}` : ''}
      </Typography.Text>
      <Typography.Paragraph
        style={{ marginTop: 4, marginBottom: 0, whiteSpace: 'pre-wrap' }}
        type={value ? undefined : 'secondary'}
        editable={{
          // Без явного text в редактор попал бы placeholder — и «приглашение»
          // сохранилось бы как настоящее описание.
          text: value,
          onChange: (next) => {
            if (next !== value) onChange(next);
          },
          tooltip: 'Изменить',
          autoSize: { minRows: 2, maxRows: 14 },
          triggerType: ['text', 'icon'],
        }}
      >
        {/* Пустое поле нечем нажать, поэтому вместо него показываем приглашение. */}
        {value || placeholder}
      </Typography.Paragraph>
    </div>
  );
}

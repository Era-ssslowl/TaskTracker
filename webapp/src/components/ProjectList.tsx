import { useMemo, useState } from 'react';
import { Badge, Button, Empty, Flex, Input, Progress, Tooltip, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { flatten, isClosed, type TaskNode } from '../types.ts';
import { StatusTag } from './Controls.tsx';

/**
 * Левая колонка — список глобальных задач (корневых). Это точка входа:
 * подробности и подзадачи открываются справа по выбору проекта.
 */
export function ProjectList({
  projects,
  selectedRootId,
  onSelect,
  onCreate,
}: {
  projects: TaskNode[];
  selectedRootId: number | null;
  onSelect: (id: number) => void;
  onCreate: () => void;
}) {
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    // Ищем по всему поддереву: проект остаётся в списке, если совпала подзадача.
    return projects.filter((p) =>
      flatten([p]).some((n) => `${n.title}\n${n.description}`.toLowerCase().includes(q)),
    );
  }, [projects, query]);

  return (
    <Flex vertical style={{ height: '100%' }}>
      <div style={{ padding: 12, borderBottom: '1px solid rgba(128,128,128,0.2)' }}>
        <Flex gap={8} align="center" justify="space-between" style={{ marginBottom: 10 }}>
          <Typography.Text strong>Задачи</Typography.Text>
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={onCreate}>
            Новая
          </Button>
        </Flex>
        <Input.Search
          allowClear
          size="small"
          placeholder="Поиск"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="tt-scroll" style={{ flex: 1, padding: '4px 0' }}>
        {visible.length === 0 ? (
          <Empty
            style={{ marginTop: 48 }}
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={projects.length === 0 ? 'Задач пока нет' : 'Ничего не найдено'}
          />
        ) : (
          visible.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              selected={project.id === selectedRootId}
              onSelect={onSelect}
            />
          ))
        )}
      </div>
    </Flex>
  );
}

function ProjectRow({
  project,
  selected,
  onSelect,
}: {
  project: TaskNode;
  selected: boolean;
  onSelect: (id: number) => void;
}) {
  const { done, total } = project.progress;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  const splitCount = flatten([project]).filter((n) => n.needsSplit).length;

  return (
    <div
      className={`tt-project-item ${selected ? 'tt-selected' : ''}`}
      style={{ padding: '9px 12px 9px 9px' }}
      onClick={() => onSelect(project.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onSelect(project.id);
      }}
    >
      <Flex align="center" gap={8} style={{ marginBottom: 5 }}>
        <Typography.Text
          strong
          className="tt-title"
          delete={isClosed(project.status)}
          type={isClosed(project.status) ? 'secondary' : undefined}
          style={{ flex: 1 }}
        >
          {project.title}
        </Typography.Text>

        {splitCount > 0 && (
          <Tooltip title={`Крупных задач без подзадач: ${splitCount}`}>
            <Badge count={splitCount} size="small" color="#d48806" />
          </Tooltip>
        )}
      </Flex>

      <Flex align="center" gap={8}>
        <StatusTag status={project.status} />
        <Progress
          percent={percent}
          size="small"
          showInfo={false}
          status={percent === 100 ? 'success' : 'normal'}
          style={{ flex: 1, margin: 0 }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
          {done}/{total}
        </Typography.Text>
      </Flex>
    </div>
  );
}

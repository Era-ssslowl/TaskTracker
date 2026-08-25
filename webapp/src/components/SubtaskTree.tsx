import { useMemo, useRef, useState } from 'react';
import { Checkbox, Empty, Flex, Tag, Tooltip, Tree, Typography } from 'antd';
import type { TreeDataNode, TreeProps } from 'antd';
import { flatten, isClosed, type Status, type TaskNode } from '../types.ts';
import { SizeTag, StatusTag } from './Controls.tsx';
import { findById, resolveDrop, type DropPosition, type MoveTarget } from '../dnd.ts';

/**
 * Дерево подзадач. Перетаскивание берём у antd — своя реализация DnD здесь
 * не нужна.
 *
 * Развёрнутость хранится «от обратного»: помним свёрнутые узлы, а не
 * развёрнутые. Тогда подзадачи, созданные Claude через MCP, появляются
 * раскрытыми сами, без синхронизации списка ключей после каждой перезагрузки.
 */
export function SubtaskTree({
  nodes,
  selectedId,
  onSelect,
  onToggleDone,
  onMove,
}: {
  nodes: TaskNode[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  onToggleDone: (id: number, status: Status) => void;
  onMove: (id: number, target: MoveTarget) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const dragId = useRef<number | null>(null);

  const treeData = useMemo(() => nodes.map((n) => toTreeNode(n, onToggleDone)), [nodes, onToggleDone]);

  const expandedKeys = useMemo(
    () => flatten(nodes).map((n) => n.id).filter((id) => !collapsed.has(id)),
    [nodes, collapsed],
  );

  if (nodes.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="Подзадач нет — задача выполняется целиком"
        style={{ margin: '24px 0' }}
      />
    );
  }

  const handleDrop: TreeProps['onDrop'] = (info) => {
    const dragged = Number(info.dragNode.key);
    const dropped = Number(info.node.key);

    // pos — путь узла вида «0-2-1»; последний сегмент даёт индекс среди
    // соседей, а разница с dropPosition — сторону вставки.
    const ownIndex = Number(info.node.pos.split('-').pop());
    const relative = info.dropPosition - ownIndex;
    const position: DropPosition = !info.dropToGap ? 'into' : relative < 0 ? 'before' : 'after';

    const target = resolveDrop(nodes, dragged, dropped, position);
    if (target) onMove(dragged, target);
  };

  /** Не даём бросить задачу внутрь её же поддерева — сервер это тоже отвергнет. */
  const allowDrop: TreeProps['allowDrop'] = ({ dropNode }) => {
    const id = dragId.current;
    if (id === null) return true;
    const dragged = findById(nodes, id);
    if (!dragged) return true;
    return !flatten([dragged]).some((n) => n.id === Number(dropNode.key));
  };

  return (
    <Tree
      className="tt-tree"
      treeData={treeData}
      blockNode
      draggable={{ icon: false }}
      selectedKeys={selectedId === null ? [] : [selectedId]}
      expandedKeys={expandedKeys}
      onExpand={(keys) => {
        const open = new Set(keys.map(Number));
        setCollapsed(new Set(flatten(nodes).map((n) => n.id).filter((id) => !open.has(id))));
      }}
      onSelect={(keys) => {
        const key = keys[0];
        if (key !== undefined) onSelect(Number(key));
      }}
      onDragStart={({ node }) => (dragId.current = Number(node.key))}
      onDragEnd={() => (dragId.current = null)}
      allowDrop={allowDrop}
      onDrop={handleDrop}
    />
  );
}

function toTreeNode(node: TaskNode, onToggleDone: (id: number, status: Status) => void): TreeDataNode {
  return {
    key: node.id,
    title: <Row node={node} onToggleDone={onToggleDone} />,
    children: node.children.map((c) => toTreeNode(c, onToggleDone)),
  };
}

function Row({
  node,
  onToggleDone,
}: {
  node: TaskNode;
  onToggleDone: (id: number, status: Status) => void;
}) {
  const closed = isClosed(node.status);

  return (
    <Flex align="center" gap={8} style={{ width: '100%' }} className={closed ? 'tt-done' : undefined}>
      <Tooltip title={node.isLeaf ? undefined : 'Закрывается автоматически, когда закрыты все подзадачи'}>
        {/* Флажок меняет статус, но не должен ещё и открывать задачу справа. */}
        <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex' }}>
          <Checkbox
            checked={node.status === 'done'}
            disabled={!node.isLeaf}
            onChange={(e) => onToggleDone(node.id, e.target.checked ? 'done' : 'todo')}
          />
        </span>
      </Tooltip>

      <Typography.Text type="secondary" style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
        #{node.id}
      </Typography.Text>

      <Typography.Text className="tt-title" style={{ flex: 1 }}>
        {node.title}
      </Typography.Text>

      {node.status !== 'todo' && node.status !== 'done' && <StatusTag status={node.status} />}
      {node.size && <SizeTag size={node.size} />}

      {!node.isLeaf && (
        <Tooltip title="Готово листьев в поддереве">
          <Tag style={{ marginInlineEnd: 0, fontVariantNumeric: 'tabular-nums' }}>
            {node.progress.done}/{node.progress.total}
          </Tag>
        </Tooltip>
      )}

      {node.needsSplit && (
        <Tag color="warning" style={{ marginInlineEnd: 0 }}>
          пора дробить
        </Tag>
      )}
    </Flex>
  );
}

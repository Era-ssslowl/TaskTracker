import { Select, Tag, Tooltip } from 'antd';
import { SIZE_LABEL, SIZES, STATUS_COLOR, STATUS_LABEL, STATUSES, type Size, type Status } from '../types.ts';

/**
 * Статус составной задачи вычисляется сервером из подзадач, поэтому селект
 * блокируется — с подсказкой, объясняющей почему, а не молча.
 */
export function StatusSelect({
  value,
  isLeaf,
  onChange,
}: {
  value: Status;
  isLeaf: boolean;
  onChange: (status: Status) => void;
}) {
  const select = (
    <Select<Status>
      value={value}
      onChange={onChange}
      disabled={!isLeaf}
      style={{ width: 168 }}
      options={STATUSES.map((status) => ({
        value: status,
        label: <StatusTag status={status} />,
      }))}
    />
  );

  return isLeaf ? (
    select
  ) : (
    <Tooltip title="Вычисляется из подзадач: закрой или измени их">{select}</Tooltip>
  );
}

export function StatusTag({ status }: { status: Status }) {
  return (
    <Tag color={STATUS_COLOR[status]} style={{ marginInlineEnd: 0 }}>
      {STATUS_LABEL[status]}
    </Tag>
  );
}

/**
 * Оценка живёт только на листьях: у составной задачи объём определяют
 * подзадачи, и сервер снимает её собственную оценку при дроблении.
 */
export function SizeSelect({
  value,
  isLeaf,
  onChange,
}: {
  value: Size | null;
  isLeaf: boolean;
  onChange: (size: Size | null) => void;
}) {
  const select = (
    <Select<Size | null>
      value={value}
      onChange={onChange}
      disabled={!isLeaf}
      allowClear
      placeholder="Оценка объёма"
      style={{ width: 300 }}
      options={SIZES.map((size) => ({ value: size, label: SIZE_LABEL[size] }))}
    />
  );

  return isLeaf ? (
    select
  ) : (
    <Tooltip title="Объём составной задачи определяют её подзадачи">{select}</Tooltip>
  );
}

export function SizeTag({ size }: { size: Size }) {
  const oversized = size === 'l' || size === 'xl';
  return (
    <Tooltip title={SIZE_LABEL[size]}>
      <Tag color={oversized ? 'warning' : 'default'} style={{ marginInlineEnd: 0 }}>
        {size.toUpperCase()}
      </Tag>
    </Tooltip>
  );
}

import { useEffect, useState } from 'react';
import { Alert, Form, Input, Modal, Select, Typography } from 'antd';
import { SIZE_LABEL, SIZES, type Size } from '../types.ts';

/**
 * Дробление задачи — основная операция трекера, поэтому вводится списком:
 * строка = подзадача. Так разбить работу на семь шагов стоит одного действия,
 * а не семи.
 */
export function SplitModal({
  open,
  parentTitle,
  parentHadSize,
  busy,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  parentTitle: string;
  parentHadSize: boolean;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (subtasks: { title: string; size?: Size | null }[]) => void;
}) {
  const [text, setText] = useState('');
  const [size, setSize] = useState<Size | null>(null);

  useEffect(() => {
    if (open) {
      setText('');
      setSize(null);
    }
  }, [open]);

  const titles = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <Modal
      open={open}
      title={`Раздробить: ${parentTitle}`}
      okText={titles.length > 0 ? `Создать подзадач: ${titles.length}` : 'Создать'}
      cancelText="Отмена"
      okButtonProps={{ disabled: titles.length === 0, loading: busy }}
      onCancel={onCancel}
      onOk={() => onSubmit(titles.map((title) => ({ title, size })))}
      width={620}
      destroyOnHidden
    >
      <Form layout="vertical">
        <Form.Item
          label="Подзадачи — по одной в строке"
          extra="Каждая подзадача должна быть самостоятельным законченным шагом."
        >
          <Input.TextArea
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoSize={{ minRows: 6, maxRows: 16 }}
            placeholder={'Спроектировать схему таблиц\nНаписать миграцию\nПокрыть тестами'}
            autoFocus
          />
        </Form.Item>

        <Form.Item label="Оценка для всех созданных подзадач" extra="Потом её можно уточнить у каждой отдельно.">
          <Select<Size | null>
            value={size}
            onChange={setSize}
            allowClear
            placeholder="без оценки"
            options={SIZES.map((s) => ({ value: s, label: SIZE_LABEL[s] }))}
          />
        </Form.Item>

        {parentHadSize && (
          <Alert
            type="info"
            showIcon
            message="Собственная оценка задачи будет снята"
            description="Объём составной задачи определяют её подзадачи, поэтому отдельная оценка у неё больше не нужна."
          />
        )}

        {titles.length > 0 && (
          <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
            Будет создано: {titles.join(' · ')}
          </Typography.Paragraph>
        )}
      </Form>
    </Modal>
  );
}

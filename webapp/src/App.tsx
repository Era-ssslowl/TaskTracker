import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  ConfigProvider,
  Empty,
  Flex,
  Input,
  Layout,
  Modal,
  Spin,
  Tooltip,
  Typography,
} from 'antd';
import ruRU from 'antd/locale/ru_RU';
import { BulbOutlined, ThunderboltOutlined } from '@ant-design/icons';

import { ApiError, api } from './api.ts';
import { buildTheme, cssVars } from './theme.ts';
import { pathTo, type Size, type Status, type TaskNode } from './types.ts';
import { findById, type MoveTarget } from './dnd.ts';
import { ProjectList } from './components/ProjectList.tsx';
import { TaskDetail } from './components/TaskDetail.tsx';
import { SplitModal } from './components/SplitModal.tsx';

const THEME_KEY = 'tt.theme';

export default function App() {
  // Выбранная тема переживает перезагрузку; пока выбора не было — идём за системой.
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
  }, [dark]);

  return (
    <ConfigProvider locale={ruRU} theme={buildTheme(dark)}>
      <AntApp style={{ height: '100%' }}>
        <div style={{ height: '100%', ...cssVars(dark) } as React.CSSProperties}>
          <Shell dark={dark} onToggleTheme={() => setDark((d) => !d)} />
        </div>
      </AntApp>
    </ConfigProvider>
  );
}

function Shell({ dark, onToggleTheme }: { dark: boolean; onToggleTheme: () => void }) {
  const { message } = AntApp.useApp();

  const [forest, setForest] = useState<TaskNode[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const reload = useCallback(async () => {
    const tree = await api.tree();
    setForest(tree);
    // Выбранная задача могла исчезнуть — например, её удалили вместе с веткой
    // или Claude перестроил дерево через MCP.
    setSelectedId((current) => {
      if (current === null) return findFirstId(tree);
      return findById(tree, current) ? current : findFirstId(tree);
    });
  }, []);

  useEffect(() => {
    reload()
      .catch((err: unknown) => message.error(describe(err)))
      .finally(() => setLoading(false));
  }, [reload, message]);

  /** Мутация: ошибку показываем сообщением, дерево перечитываем целиком. */
  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      try {
        await fn();
        await reload();
      } catch (err) {
        message.error(describe(err));
      } finally {
        setBusy(false);
      }
    },
    [reload, message],
  );

  const selected = useMemo(
    () => (selectedId === null ? null : findById(forest, selectedId)),
    [forest, selectedId],
  );
  const path = useMemo(
    () => (selectedId === null ? [] : pathTo(forest, selectedId)),
    [forest, selectedId],
  );

  const handleStatus = useCallback(
    (id: number, status: Status) => run(() => api.setStatus(id, status)),
    [run],
  );
  const handlePatch = useCallback(
    (id: number, patch: { title?: string; description?: string; acceptance?: string; size?: Size | null }) =>
      run(() => api.update(id, patch)),
    [run],
  );
  const handleMove = useCallback(
    (id: number, target: MoveTarget) => run(() => api.move(id, target)),
    [run],
  );

  const showNext = useCallback(async () => {
    try {
      const task = await api.next();
      if (!task) return message.info('Свободных задач нет — всё закрыто или заблокировано.');
      setSelectedId(task.id);
      message.success(`Дальше: ${task.title}`);
    } catch (err) {
      message.error(describe(err));
    }
  }, [message]);

  return (
    <Layout style={{ height: '100%' }}>
      <Layout.Header>
        <Flex align="center" justify="space-between" style={{ height: '100%' }}>
          <Typography.Text strong style={{ color: '#fff', fontSize: 16 }}>
            Трекер задач
          </Typography.Text>

          <Flex gap={8} align="center">
            <Button icon={<ThunderboltOutlined />} onClick={showNext}>
              Что дальше
            </Button>
            <Tooltip title={dark ? 'Светлая тема' : 'Тёмная тема'}>
              <Button icon={<BulbOutlined />} onClick={onToggleTheme} />
            </Tooltip>
          </Flex>
        </Flex>
      </Layout.Header>

      <Layout>
        <Layout.Sider width={320} theme="light" style={{ borderRight: '1px solid rgba(128,128,128,0.2)' }}>
          <ProjectList
            projects={forest}
            selectedRootId={path[0]?.id ?? null}
            onSelect={setSelectedId}
            onCreate={() => {
              setNewTitle('');
              setNewOpen(true);
            }}
          />
        </Layout.Sider>

        <Layout.Content className="tt-scroll">
          <Spin spinning={loading || busy}>
            {selected ? (
              <TaskDetail
                task={selected}
                path={path}
                onSelect={setSelectedId}
                onPatch={handlePatch}
                onStatus={handleStatus}
                onMove={handleMove}
                onSplit={() => setSplitOpen(true)}
                onDelete={() => run(() => api.remove(selected.id))}
              />
            ) : (
              <Flex align="center" justify="center" style={{ height: '100%', minHeight: 320 }}>
                <Empty
                  description={
                    loading ? 'Загрузка' : 'Выбери задачу слева или создай новую — Claude тоже может добавить их через MCP'
                  }
                />
              </Flex>
            )}
          </Spin>
        </Layout.Content>
      </Layout>

      <SplitModal
        open={splitOpen}
        parentTitle={selected?.title ?? ''}
        parentHadSize={selected?.size !== null && selected?.size !== undefined}
        busy={busy}
        onCancel={() => setSplitOpen(false)}
        onSubmit={(subtasks) => {
          if (!selected) return;
          setSplitOpen(false);
          void run(() => api.createSubtasks(selected.id, subtasks));
        }}
      />

      <Modal
        open={newOpen}
        title="Новая задача"
        okText="Создать"
        cancelText="Отмена"
        okButtonProps={{ disabled: newTitle.trim() === '' }}
        onCancel={() => setNewOpen(false)}
        onOk={() => {
          const title = newTitle.trim();
          if (!title) return;
          setNewOpen(false);
          void run(async () => {
            const task = await api.create({ title });
            setSelectedId(task.id);
          });
        }}
        destroyOnHidden
      >
        <Input
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onPressEnter={() => {
            if (newTitle.trim()) {
              setNewOpen(false);
              void run(async () => {
                const task = await api.create({ title: newTitle.trim() });
                setSelectedId(task.id);
              });
            }
          }}
          placeholder="Название задачи верхнего уровня"
          autoFocus
        />
      </Modal>
    </Layout>
  );
}

function findFirstId(forest: TaskNode[]): number | null {
  return forest[0]?.id ?? null;
}

function describe(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

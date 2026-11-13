'use client';

import { CopyOutlined, DeleteOutlined, HolderOutlined, PlusOutlined } from '@ant-design/icons';
import {
  DndContext,
  type DragEndEvent,
  type UniqueIdentifier,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Alert, Button, Form, Space, Table, Tooltip, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  createContext,
  type CSSProperties,
  type ClipboardEvent,
  type HTMLAttributes,
  type Key,
  useContext,
  useMemo,
} from 'react';
import { applyPaste } from '@/lib/table-paste';
import { looksLikeTable, parseTsv } from '@/lib/tsv';
import { getControl } from './controls';
import { buildRules, newRowDefaults } from './derive';
import type { TableField as TableFieldDef } from './schema';

type RowData = { key: number; index: number };
type NamePath = (string | number)[];

/* --- Drag handle + sortable row (theo ví dụ sortable row của Antd) --- */

interface HandleCtx {
  setActivatorNodeRef?: (el: HTMLElement | null) => void;
  listeners?: Record<string, unknown>;
  attributes?: Record<string, unknown>;
}
const RowContext = createContext<HandleCtx>({});

function DragHandle() {
  const { setActivatorNodeRef, listeners, attributes } = useContext(RowContext);
  return (
    <Button
      type="text"
      size="small"
      icon={<HolderOutlined />}
      style={{ cursor: 'move' }}
      ref={setActivatorNodeRef}
      aria-label="Kéo để sắp xếp"
      {...attributes}
      {...listeners}
    />
  );
}

function SortableRow(props: HTMLAttributes<HTMLTableRowElement> & { 'data-row-key': Key }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props['data-row-key'] as UniqueIdentifier });
  const style: CSSProperties = {
    ...props.style,
    transform: CSS.Translate.toString(transform),
    transition,
    ...(isDragging ? { position: 'relative', zIndex: 9999 } : {}),
  };
  const ctx = useMemo<HandleCtx>(
    () => ({
      setActivatorNodeRef,
      listeners: listeners as Record<string, unknown>,
      attributes: attributes as unknown as Record<string, unknown>,
    }),
    [setActivatorNodeRef, listeners, attributes],
  );
  return (
    <RowContext.Provider value={ctx}>
      <tr {...props} ref={setNodeRef} style={style} />
    </RowContext.Provider>
  );
}

/* --------------------------------- Table --------------------------------- */

export function TableField({ field, prefix = [] }: { field: TableFieldDef; prefix?: NamePath }) {
  const form = Form.useFormInstance();
  const listName: NamePath = [...prefix, field.name];
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const columns = field.columns;
  const canPaste = field.paste !== false;

  return (
    <Form.Item label={field.label} tooltip={field.help} required={field.minRows ? true : undefined}>
      <Form.List name={listName}>
        {(fields, { add, remove, move }, { errors }) => {
          const canAdd = field.maxRows === undefined || fields.length < field.maxRows;
          const canRemove = fields.length > (field.minRows ?? 0);

          const onDragEnd = ({ active, over }: DragEndEvent) => {
            if (!over || active.id === over.id) return;
            const from = fields.findIndex((f) => f.key === active.id);
            const to = fields.findIndex((f) => f.key === over.id);
            if (from >= 0 && to >= 0) move(from, to);
          };

          const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
            if (!canPaste) return;
            const text = e.clipboardData.getData('text/plain');
            if (!looksLikeTable(text)) return; // dán một giá trị đơn -> để mặc định
            e.preventDefault();
            const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-row][data-col]');
            const current = (form.getFieldValue(listName) as Record<string, unknown>[]) ?? [];
            const next = applyPaste({
              current,
              matrix: parseTsv(text),
              startRow: cell ? Number(cell.dataset.row) : current.length,
              startCol: cell ? Number(cell.dataset.col) : 0,
              columns,
              newRow: () => newRowDefaults(field),
              maxRows: field.maxRows,
            });
            form.setFieldValue(listName, next);
          };

          const tableColumns: ColumnsType<RowData> = [
            { key: 'sort', width: 40, fixed: 'left', render: () => <DragHandle /> },
            {
              key: 'no',
              width: 44,
              title: '#',
              render: (_, r) => <Typography.Text type="secondary">{r.index + 1}</Typography.Text>,
            },
            ...columns.map((col, ci) => ({
              key: col.name,
              title: col.label,
              width: col.width ?? 160,
              render: (_: unknown, r: RowData) => {
                const Control = getControl(col.type);
                if (!Control) {
                  return <Alert type="error" message={`Chưa đăng ký loại "${col.type}"`} />;
                }
                return (
                  <div data-row={r.index} data-col={ci}>
                    <Form.Item name={[r.index, col.name]} rules={buildRules(col)} noStyle>
                      <Control field={col} />
                    </Form.Item>
                  </div>
                );
              },
            })),
            {
              key: 'actions',
              width: 84,
              fixed: 'right',
              render: (_, r) => (
                <Space size={0}>
                  <Tooltip title="Nhân bản dòng">
                    <Button
                      type="text"
                      size="small"
                      icon={<CopyOutlined />}
                      disabled={!canAdd}
                      onClick={() => {
                        const row = form.getFieldValue([...listName, r.index]) as unknown;
                        add(structuredClone(row), r.index + 1);
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="Xóa dòng">
                    <Button
                      type="text"
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      disabled={!canRemove}
                      onClick={() => remove(r.index)}
                    />
                  </Tooltip>
                </Space>
              ),
            },
          ];

          const data: RowData[] = fields.map((f, index) => ({ key: f.key, index }));

          return (
            <div onPaste={onPaste}>
              <DndContext
                sensors={sensors}
                modifiers={[restrictToVerticalAxis]}
                onDragEnd={onDragEnd}
              >
                <SortableContext
                  items={data.map((d) => d.key)}
                  strategy={verticalListSortingStrategy}
                >
                  <Table<RowData>
                    size="small"
                    bordered
                    pagination={false}
                    rowKey="key"
                    columns={tableColumns}
                    dataSource={data}
                    components={{ body: { row: SortableRow } }}
                    scroll={{ x: 'max-content', y: data.length > 10 ? 420 : undefined }}
                    locale={{ emptyText: 'Chưa có dòng nào' }}
                  />
                </SortableContext>
              </DndContext>
              <Space style={{ marginTop: 8 }} wrap>
                <Button
                  icon={<PlusOutlined />}
                  disabled={!canAdd}
                  onClick={() => add(newRowDefaults(field))}
                >
                  Thêm dòng
                </Button>
                {canPaste && (
                  <Typography.Text type="secondary">
                    {fields.length} dòng · có thể dán dữ liệu copy từ Excel / Google Sheets
                  </Typography.Text>
                )}
              </Space>
              <Form.ErrorList errors={errors} />
            </div>
          );
        }}
      </Form.List>
    </Form.Item>
  );
}

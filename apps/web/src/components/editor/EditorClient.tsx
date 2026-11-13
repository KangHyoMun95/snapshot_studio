'use client';

import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  Button,
  Form,
  Grid,
  Layout,
  Popconfirm,
  Segmented,
  Space,
  Spin,
  Splitter,
  Tabs,
  Typography,
} from 'antd';
import Link from 'next/link';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ExportButton } from '@/components/editor/ExportButton';
import { buildDefaults, FormFields } from '@/form-builder';
import { useDebounced } from '@/lib/use-debounced';
import type { Zoom } from '@/lib/preview-scale';
import { SnapFrame, type SnapFrameHandle } from '@/renderer/SnapFrame';
import type { SnapEntry } from '@/snaps';

type FormValues = Record<string, unknown>;

const ZOOM_OPTIONS: { label: string; value: Zoom }[] = [
  { label: 'Vừa khung', value: 'fit' },
  { label: '50%', value: 0.5 },
  { label: '100%', value: 1 },
];

export function EditorClient({ snap }: { snap: SnapEntry }) {
  const { form: def, html } = snap;
  const defaults = useMemo(() => buildDefaults(def.fields), [def]);
  const screens = Grid.useBreakpoint();
  const [form] = Form.useForm();
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [formKey, setFormKey] = useState(0);
  const frameHandle = useRef<SnapFrameHandle>(null);

  // Giá trị mới nhất: dùng làm initialValues mỗi khi Form được mount lại (đổi layout / đặt lại).
  const latest = useRef<FormValues>(defaults);
  // useWatch trả về {} khi Form chưa mount -> coi như chưa có dữ liệu, dùng giá trị mặc định/mới nhất
  const watchedRaw = Form.useWatch([], { form, preserve: true }) as FormValues | undefined;
  const watched = watchedRaw && Object.keys(watchedRaw).length > 0 ? watchedRaw : undefined;
  if (watched) latest.current = watched;
  const data = useDebounced(watched ?? latest.current, 150);

  const loadData = useCallback((next: FormValues) => {
    latest.current = next;
    setFormKey((k) => k + 1);
  }, []);

  const isWide = screens.md;
  const formPane = (
    <div style={{ padding: 16 }}>
      <Form
        key={formKey}
        form={form}
        layout="vertical"
        initialValues={latest.current}
        scrollToFirstError
      >
        <FormFields fields={def.fields} />
      </Form>
    </div>
  );
  const previewPane = (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ padding: '8px 12px', borderBottom: '1px solid #f0f0f0', background: '#fff' }}>
        <Space>
          <Typography.Text type="secondary">
            {def.viewport.width}×{def.viewport.height}
          </Typography.Text>
          <Segmented
            size="small"
            options={ZOOM_OPTIONS}
            value={zoom}
            onChange={(v) => setZoom(v as Zoom)}
          />
        </Space>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <SnapFrame
          html={html}
          data={data}
          computed={def.computed}
          viewport={def.viewport}
          zoom={zoom}
          handleRef={frameHandle}
        />
      </div>
    </div>
  );

  return (
    <Layout style={{ height: '100vh' }}>
      <Layout.Header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: '0 16px',
          background: '#fff',
          borderBottom: '1px solid #f0f0f0',
        }}
      >
        <Link href="/">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label="Về danh sách snap" />
        </Link>
        <Typography.Text strong style={{ flex: 1 }}>
          {def.name}
        </Typography.Text>
        <Popconfirm
          title="Đặt lại mặc định?"
          description="Dữ liệu đang nhập sẽ bị thay bằng giá trị mặc định."
          okText="Đặt lại"
          cancelText="Hủy"
          onConfirm={() => loadData(defaults)}
        >
          <Button icon={<ReloadOutlined />}>Đặt lại mặc định</Button>
        </Popconfirm>
        <ExportButton
          snapId={def.id}
          getDocument={() => frameHandle.current?.getDocument() ?? null}
        />
      </Layout.Header>
      <Layout.Content style={{ minHeight: 0 }}>
        {isWide === undefined ? (
          <Spin style={{ margin: 48 }} />
        ) : isWide ? (
          <Splitter style={{ height: '100%' }}>
            <Splitter.Panel defaultSize="42%" min="340px" max="70%">
              {formPane}
            </Splitter.Panel>
            <Splitter.Panel>{previewPane}</Splitter.Panel>
          </Splitter>
        ) : (
          <Tabs
            style={{ height: '100%', padding: '0 12px' }}
            items={[
              { key: 'form', label: 'Form', children: formPane },
              {
                key: 'preview',
                label: 'Preview',
                children: <div style={{ height: '70vh' }}>{previewPane}</div>,
              },
            ]}
          />
        )}
      </Layout.Content>
    </Layout>
  );
}

'use client';

import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import {
  App,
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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExportButton } from '@/components/editor/ExportButton';
import { PresetBar } from '@/components/editor/PresetBar';
import { UserMenu } from '@/components/UserMenu';
import { buildDefaults, buildZod, FormFields } from '@/form-builder';
import { clearDraft, loadDraft, saveDraft } from '@/lib/draft';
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
  const { form: def, templateUrl } = snap;
  const defaults = useMemo(() => buildDefaults(def.fields), [def]);
  const screens = Grid.useBreakpoint();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [formKey, setFormKey] = useState(0);
  const frameHandle = useRef<SnapFrameHandle>(null);

  // Giá trị mới nhất: dùng làm initialValues mỗi khi Form được mount lại (đổi layout / đặt lại).
  const latest = useRef<FormValues>(defaults);
  // useWatch trả về {} khi Form chưa mount -> coi như chưa có dữ liệu, dùng giá trị mặc định/mới nhất
  const watchedRaw = Form.useWatch([], { form, preserve: true }) as FormValues | undefined;
  const watched = watchedRaw && Object.keys(watchedRaw).length > 0 ? watchedRaw : undefined;
  // Đang nạp dữ liệu mới (preset/nháp/đặt lại): bỏ qua giá trị cũ của useWatch cho tới khi Form mới mount.
  const loading = useRef(false);
  if (watched && !loading.current) latest.current = watched;
  const data = useDebounced(loading.current ? latest.current : (watched ?? latest.current), 150);

  const loadData = useCallback((next: FormValues) => {
    latest.current = next;
    loading.current = true;
    setFormKey((k) => k + 1);
  }, []);

  // Nháp: khôi phục một lần sau khi mount (tránh lệch hydration), rồi tự lưu mỗi khi dữ liệu đổi.
  const [draftReady, setDraftReady] = useState(false);
  useEffect(() => {
    const draft = loadDraft(def.id);
    if (draft && draft.version === def.version) {
      const parsed = buildZod(def.fields).safeParse(draft.data);
      if (parsed.success) {
        loadData(parsed.data);
        void message.info('Đã khôi phục bản nháp gần nhất');
      } else {
        clearDraft(def.id);
      }
    }
    setDraftReady(true);
  }, [def, loadData, message]);
  useEffect(() => {
    if (draftReady) saveDraft(def.id, { version: def.version, data });
  }, [draftReady, def, data]);

  // Form mới đã mount với initialValues mới. Store của Form instance vẫn giữ giá trị cũ
  // (rc-field-form ưu tiên store hơn initialValues) nên phải resetFields() để áp giá trị vừa nạp.
  useEffect(() => {
    if (formKey > 0) form.resetFields();
    loading.current = false;
  }, [formKey, form]);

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
          templateUrl={templateUrl}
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
          flexWrap: 'wrap',
          height: 'auto',
          minHeight: 64,
          padding: '8px 16px',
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
        <PresetBar
          def={def}
          defaults={defaults}
          getData={() => form.getFieldsValue(true) as FormValues}
          validate={() =>
            form.validateFields().then(
              () => true,
              () => false,
            )
          }
          onLoad={loadData}
        />
        <Popconfirm
          title="Đặt lại mặc định?"
          description="Dữ liệu đang nhập sẽ bị thay bằng giá trị mặc định."
          okText="Đặt lại"
          cancelText="Hủy"
          onConfirm={() => {
            clearDraft(def.id);
            loadData(defaults);
          }}
        >
          <Button icon={<ReloadOutlined />}>Đặt lại mặc định</Button>
        </Popconfirm>
        <UserMenu />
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

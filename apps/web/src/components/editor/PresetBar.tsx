'use client';

import { DeleteOutlined, SaveOutlined } from '@ant-design/icons';
import { createPresetSchema } from '@snapshot/shared';
import { App, Button, Form, Input, Modal, Popconfirm, Select, Space } from 'antd';
import { useState } from 'react';
import { buildZod, type FormDefinition } from '@/form-builder';
import { useCreatePreset, useDeletePreset, usePresets, useUpdatePreset } from '@/lib/api';
import { ApiRequestError } from '@/lib/api-client';
import { applyFieldErrors, zodRule } from '@/lib/form-errors';

interface Props {
  def: FormDefinition;
  /** Lấy toàn bộ dữ liệu form hiện tại (đã qua validate của Antd). */
  getData: () => Record<string, unknown>;
  /** Kiểm tra form hiện tại bằng rules của Antd; false nếu có lỗi (lỗi đã hiện trên form). */
  validate: () => Promise<boolean>;
  /** Nạp dữ liệu vào form. */
  onLoad: (data: Record<string, unknown>) => void;
  defaults: Record<string, unknown>;
}

const nameRule = zodRule(createPresetSchema.shape.name);

export function PresetBar({ def, getData, validate, onLoad, defaults }: Props) {
  const { message } = App.useApp();
  const { data: presets = [], isLoading } = usePresets(def.id);
  const create = useCreatePreset(def.id);
  const update = useUpdatePreset(def.id);
  const remove = useDeletePreset(def.id);
  const [selectedId, setSelectedId] = useState<string>();
  const [saveOpen, setSaveOpen] = useState(false);
  const [nameForm] = Form.useForm<{ name: string }>();
  const selected = presets.find((p) => p.id === selectedId);

  const loadPreset = (id: string) => {
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setSelectedId(id);
    const parsed = buildZod(def.fields).safeParse(preset.data);
    if (!parsed.success) {
      void message.error(
        `Mẫu "${preset.name}" (phiên bản ${preset.snapVersion}) không còn khớp với form hiện tại (phiên bản ${def.version}) — đã dùng giá trị mặc định.`,
      );
      onLoad(defaults);
      return;
    }
    if (preset.snapVersion !== def.version) {
      void message.warning(
        `Mẫu được lưu ở phiên bản ${preset.snapVersion}, form hiện tại là ${def.version}. Dữ liệu vẫn hợp lệ nên đã được nạp.`,
      );
    }
    onLoad(parsed.data);
  };

  /** Validate bằng rules Antd + zod sinh từ form trước khi gửi lên server. */
  const prepare = async (): Promise<Record<string, unknown> | null> => {
    if (!(await validate())) {
      void message.error('Dữ liệu form chưa hợp lệ, vui lòng kiểm tra các ô báo đỏ');
      return null;
    }
    const data = getData();
    const parsed = buildZod(def.fields).safeParse(data);
    if (!parsed.success) {
      void message.error(parsed.error.issues[0]?.message ?? 'Dữ liệu form chưa hợp lệ');
      return null;
    }
    return data;
  };

  const openSave = async () => {
    if (!(await prepare())) return;
    nameForm.resetFields();
    setSaveOpen(true);
  };

  const submitSave = async () => {
    const { name } = await nameForm.validateFields();
    const data = await prepare();
    if (!data) return;
    create.mutate(
      { snapId: def.id, snapVersion: def.version, name, data },
      {
        onSuccess: (p) => {
          setSaveOpen(false);
          setSelectedId(p.id);
          void message.success('Đã lưu thành mẫu');
        },
        onError: (err) => {
          if (err instanceof ApiRequestError && err.status === 409) {
            nameForm.setFields([{ name: 'name', errors: [err.message] }]);
          } else if (err instanceof ApiRequestError && err.fieldErrors) {
            const rest = applyFieldErrors(nameForm, err.fieldErrors, new Set(['name']));
            if (rest.length) void message.error(rest.join('. '));
          } else {
            void message.error(err.message);
          }
        },
      },
    );
  };

  const doUpdate = async () => {
    if (!selected) return;
    const data = await prepare();
    if (!data) return;
    update.mutate(
      { id: selected.id, dto: { snapVersion: def.version, data } },
      {
        onSuccess: () => void message.success(`Đã cập nhật mẫu "${selected.name}"`),
        onError: (err) => void message.error(err.message),
      },
    );
  };

  const doDelete = () => {
    if (!selected) return;
    remove.mutate(selected.id, {
      onSuccess: () => {
        setSelectedId(undefined);
        void message.success('Đã xóa mẫu');
      },
      onError: (err) => void message.error(err.message),
    });
  };

  return (
    <>
      <Space wrap>
        <Select
          style={{ width: 200 }}
          placeholder="Chọn mẫu đã lưu"
          loading={isLoading}
          value={selectedId}
          allowClear
          onClear={() => setSelectedId(undefined)}
          onChange={loadPreset}
          options={presets.map((p) => ({ value: p.id, label: p.name }))}
          notFoundContent="Chưa có mẫu nào"
        />
        <Button icon={<SaveOutlined />} onClick={openSave}>
          Lưu thành mẫu
        </Button>
        <Button disabled={!selected} loading={update.isPending} onClick={doUpdate}>
          Cập nhật mẫu
        </Button>
        <Popconfirm
          title="Xóa mẫu này?"
          description={selected ? `Mẫu "${selected.name}" sẽ bị xóa vĩnh viễn.` : undefined}
          okText="Xóa"
          okButtonProps={{ danger: true }}
          cancelText="Hủy"
          disabled={!selected}
          onConfirm={doDelete}
        >
          <Button danger icon={<DeleteOutlined />} disabled={!selected} loading={remove.isPending}>
            Xóa mẫu
          </Button>
        </Popconfirm>
      </Space>
      <Modal
        title="Lưu thành mẫu"
        open={saveOpen}
        okText="Lưu"
        cancelText="Hủy"
        confirmLoading={create.isPending}
        onOk={submitSave}
        onCancel={() => setSaveOpen(false)}
        destroyOnHidden
      >
        <Form form={nameForm} layout="vertical" onFinish={submitSave}>
          <Form.Item name="name" label="Tên mẫu" rules={[nameRule]}>
            <Input autoFocus maxLength={100} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

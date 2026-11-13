'use client';

import { DeleteOutlined, PictureOutlined } from '@ant-design/icons';
import {
  App,
  Button,
  ColorPicker,
  DatePicker,
  Image,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  TimePicker,
  Upload,
} from 'antd';
import dayjs from 'dayjs';
import type { ComponentType } from 'react';
import { normalizeOptions } from './registry';
import type { LeafField } from './schema';

/** Component Antd nhận `value`/`onChange` từ `Form.Item`. Dữ liệu luôn là kiểu JSON (chuỗi/số/bool/mảng). */
export interface ControlProps {
  field: LeafField;
  value?: unknown;
  onChange?: (value: unknown) => void;
  id?: string;
}

const ISO_DATE = 'YYYY-MM-DD';
const TIME = 'HH:mm';

function TextControl({ field, value, onChange, id }: ControlProps) {
  return (
    <Input
      id={id}
      value={(value as string | undefined) ?? ''}
      placeholder={field.placeholder}
      maxLength={field.maxLength}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

function TextareaControl({ field, value, onChange, id }: ControlProps) {
  return (
    <Input.TextArea
      id={id}
      value={(value as string | undefined) ?? ''}
      rows={field.rows ?? 3}
      placeholder={field.placeholder}
      maxLength={field.maxLength}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

function NumberControl({ field, value, onChange, id }: ControlProps) {
  return (
    <InputNumber
      id={id}
      style={{ width: '100%' }}
      value={value as number | null | undefined}
      placeholder={field.placeholder}
      min={field.min}
      max={field.max}
      step={field.step}
      precision={field.precision}
      suffix={field.suffix}
      onChange={(v) => onChange?.(v ?? undefined)}
    />
  );
}

function DateControl({ field, value, onChange, id }: ControlProps) {
  const d = typeof value === 'string' && value ? dayjs(value, ISO_DATE) : null;
  return (
    <DatePicker
      id={id}
      style={{ width: '100%' }}
      placeholder={field.placeholder}
      value={d && d.isValid() ? d : null}
      format="DD/MM/YYYY"
      onChange={(next) => onChange?.(next ? next.format(ISO_DATE) : undefined)}
    />
  );
}

function TimeControl({ field, value, onChange, id }: ControlProps) {
  const t = typeof value === 'string' && value ? dayjs(value, TIME) : null;
  return (
    <TimePicker
      id={id}
      style={{ width: '100%' }}
      placeholder={field.placeholder}
      value={t && t.isValid() ? t : null}
      format={TIME}
      needConfirm={false}
      onChange={(next) => onChange?.(next ? next.format(TIME) : undefined)}
    />
  );
}

function SelectControl({ field, value, onChange, id }: ControlProps) {
  return (
    <Select
      id={id}
      style={{ width: '100%' }}
      mode={field.mode}
      allowClear={!field.required}
      placeholder={field.placeholder}
      options={normalizeOptions(field.options)}
      value={value as string | number | (string | number)[] | undefined}
      onChange={(v) => onChange?.(v)}
    />
  );
}

function ColorControl({ value, onChange }: ControlProps) {
  return (
    <ColorPicker
      showText
      allowClear
      value={(value as string | undefined) || undefined}
      onChange={(c) => onChange?.(c.toHexString())}
      onClear={() => onChange?.(undefined)}
    />
  );
}

function CheckboxControl({ value, onChange }: ControlProps) {
  return <Switch checked={Boolean(value)} onChange={(v) => onChange?.(v)} />;
}

function ImageControl({ field, value, onChange }: ControlProps) {
  const { message } = App.useApp();
  const src = value as string | undefined;
  const maxKB = field.max ?? 2048;
  return (
    <Space align="center">
      {src && <Image src={src} alt="" width={56} height={56} style={{ objectFit: 'cover' }} />}
      <Upload
        accept="image/*"
        showUploadList={false}
        beforeUpload={(file) => {
          if (file.size > maxKB * 1024) {
            void message.error(`Ảnh vượt quá ${maxKB}KB`);
            return Upload.LIST_IGNORE;
          }
          const reader = new FileReader();
          reader.onload = () => onChange?.(reader.result as string);
          reader.readAsDataURL(file);
          return false; // đọc thành data URL, không upload lên server
        }}
      >
        <Button icon={<PictureOutlined />}>{src ? 'Đổi ảnh' : 'Chọn ảnh'}</Button>
      </Upload>
      {src && <Button icon={<DeleteOutlined />} danger onClick={() => onChange?.(undefined)} />}
    </Space>
  );
}

const controls = new Map<string, ComponentType<ControlProps>>();

/** Đăng ký component cho một loại field (cặp với `registerKind` trong registry.ts). */
export function registerControl(type: string, Control: ComponentType<ControlProps>): void {
  controls.set(type, Control);
}

export function getControl(type: string): ComponentType<ControlProps> | undefined {
  return controls.get(type);
}

registerControl('text', TextControl);
registerControl('textarea', TextareaControl);
registerControl('number', NumberControl);
registerControl('date', DateControl);
registerControl('time', TimeControl);
registerControl('select', SelectControl);
registerControl('color', ColorControl);
registerControl('checkbox', CheckboxControl);
registerControl('image', ImageControl);

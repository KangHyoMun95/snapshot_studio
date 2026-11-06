'use client';

import { DeleteOutlined, PictureOutlined } from '@ant-design/icons';
import {
  Button,
  Checkbox,
  ColorPicker,
  DatePicker,
  Image,
  Input,
  InputNumber,
  Select,
  Space,
  Switch,
  Upload,
  App,
} from 'antd';
import dayjs from 'dayjs';
import { registerInput, type ControlProps } from './registry';

const ISO_DATE = 'YYYY-MM-DD';

function TextControl({ config, value, onChange, id }: ControlProps<'text'>) {
  return (
    <Input
      id={id}
      value={(value as string | undefined) ?? ''}
      placeholder={config.placeholder}
      maxLength={config.maxLength}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

function TextareaControl({ config, value, onChange, id }: ControlProps<'textarea'>) {
  return (
    <Input.TextArea
      id={id}
      value={(value as string | undefined) ?? ''}
      rows={config.rows ?? 3}
      placeholder={config.placeholder}
      maxLength={config.maxLength}
      onChange={(e) => onChange?.(e.target.value)}
    />
  );
}

function NumberControl({ config, value, onChange, id }: ControlProps<'number'>) {
  return (
    <InputNumber
      id={id}
      style={{ width: '100%' }}
      value={value as number | null | undefined}
      min={config.min}
      max={config.max}
      step={config.step}
      precision={config.precision}
      suffix={config.suffix}
      onChange={(v) => onChange?.(v ?? undefined)}
    />
  );
}

function DateControl({ config, value, onChange, id }: ControlProps<'date'>) {
  const d = typeof value === 'string' && value ? dayjs(value, ISO_DATE) : null;
  return (
    <DatePicker
      id={id}
      style={{ width: '100%' }}
      value={d && d.isValid() ? d : null}
      format={config.format ?? 'DD/MM/YYYY'}
      onChange={(next) => onChange?.(next ? next.format(ISO_DATE) : undefined)}
    />
  );
}

function SelectControl({ config, values, value, onChange, id }: ControlProps<'select'>) {
  const options = typeof config.options === 'function' ? config.options(values) : config.options;
  return (
    <Select
      id={id}
      style={{ width: '100%' }}
      mode={config.mode}
      allowClear={config.allowClear}
      options={options}
      value={value as string | number | (string | number)[] | undefined}
      onChange={(v) => onChange?.(v)}
    />
  );
}

function ColorControl({ value, onChange }: ControlProps<'color'>) {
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

function CheckboxControl({ config, value, onChange }: ControlProps<'checkbox'>) {
  const checked = Boolean(value);
  return config.variant === 'checkbox' ? (
    <Checkbox checked={checked} onChange={(e) => onChange?.(e.target.checked)} />
  ) : (
    <Switch checked={checked} onChange={(v) => onChange?.(v)} />
  );
}

function ImageControl({ config, value, onChange }: ControlProps<'image'>) {
  const { message } = App.useApp();
  const src = value as string | undefined;
  const maxKB = config.maxSizeKB ?? 2048;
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
          return false; // không upload lên server
        }}
      >
        <Button icon={<PictureOutlined />}>{src ? 'Đổi ảnh' : 'Chọn ảnh'}</Button>
      </Upload>
      {src && <Button icon={<DeleteOutlined />} danger onClick={() => onChange?.(undefined)} />}
    </Space>
  );
}

let registered = false;
/** Đăng ký các loại ô nhập mặc định (idempotent). */
export function registerBuiltInInputs(): void {
  if (registered) return;
  registered = true;
  registerInput('text', { Control: TextControl });
  registerInput('textarea', { Control: TextareaControl });
  registerInput('number', { Control: NumberControl });
  registerInput('date', { Control: DateControl });
  registerInput('select', { Control: SelectControl });
  registerInput('color', { Control: ColorControl });
  registerInput('checkbox', { Control: CheckboxControl });
  registerInput('image', { Control: ImageControl });
}

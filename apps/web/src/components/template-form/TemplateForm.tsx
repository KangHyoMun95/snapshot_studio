'use client';

import { Alert, Form, type FormInstance } from 'antd';
import { type ReactNode, useCallback } from 'react';
import type { FieldConfig, FormValues, LeafField } from '@/templates/types';
import { registerBuiltInBlocks } from './blocks';
import { FormValuesContext } from './form-values-context';
import { registerBuiltInInputs } from './inputs';
import { getBlock, getInput } from './registry';

registerBuiltInInputs();
registerBuiltInBlocks();

interface Props {
  fields: FieldConfig[];
  form: FormInstance;
  initialValues: FormValues;
}

/**
 * Form dùng chung cho mọi template: chỉ đọc `fields` rồi render bằng Antd Form.
 * Muốn thêm loại field: dùng registerInput / registerBlock trong ./registry.
 */
export function TemplateForm({ fields, form, initialValues }: Props) {
  // preserve: true -> vẫn có đủ giá trị kể cả field chưa mount (tab/panel chưa mở)
  const watched = Form.useWatch([], { form, preserve: true }) as FormValues | undefined;
  const values = watched && Object.keys(watched).length > 0 ? watched : initialValues;

  const renderField = useCallback(
    (field: FieldConfig, key: string | number): ReactNode => {
      const block = getBlock(field.type);
      if (block) return <div key={key}>{block(field, { values, renderField })}</div>;

      const def = getInput(field.type);
      if (!def || !('name' in field)) {
        return (
          <Alert
            key={key}
            type="error"
            showIcon
            message={`Chưa đăng ký loại field "${field.type}"`}
          />
        );
      }
      const { Control } = def;
      return (
        <Form.Item
          key={key}
          name={field.name}
          label={field.label}
          tooltip={field.help}
          required={field.required}
        >
          <Control config={field as LeafField} values={values} />
        </Form.Item>
      );
    },
    [values],
  );

  return (
    <FormValuesContext.Provider value={values}>
      <Form form={form} layout="vertical" initialValues={initialValues} autoComplete="off">
        {fields.map((f, i) => renderField(f, i))}
      </Form>
    </FormValuesContext.Provider>
  );
}

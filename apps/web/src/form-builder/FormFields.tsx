'use client';

import { Alert, Card, Collapse, Form } from 'antd';
import { getControl } from './controls';
import { buildRules } from './derive';
import type { FormField } from './schema';
import { TableField } from './TableField';

type NamePath = (string | number)[];

interface Props {
  fields: FormField[];
  /** Đường dẫn cha (cho `object` lồng nhau). */
  prefix?: NamePath;
}

/** Render các field của FormDefinition thành Antd Form.Item. Phải nằm trong `<Form>`. */
export function FormFields({ fields, prefix = [] }: Props) {
  return (
    <>
      {fields.map((f, i) => {
        switch (f.type) {
          case 'group':
            return (
              <Collapse
                key={`g-${i}`}
                style={{ marginBottom: 16 }}
                defaultActiveKey={f.defaultOpen === false ? [] : ['g']}
                items={[
                  {
                    key: 'g',
                    label: f.label,
                    // forceRender: field trong panel đóng vẫn được đăng ký/validate
                    forceRender: true,
                    children: <FormFields fields={f.fields} prefix={prefix} />,
                  },
                ]}
              />
            );
          case 'object':
            return (
              <Card key={f.name} size="small" title={f.label} style={{ marginBottom: 16 }}>
                <FormFields fields={f.fields} prefix={[...prefix, f.name]} />
              </Card>
            );
          case 'table':
            return <TableField key={f.name} field={f} prefix={prefix} />;
          default: {
            const Control = getControl(f.type);
            if (!Control) {
              return (
                <Alert
                  key={f.name}
                  type="error"
                  style={{ marginBottom: 16 }}
                  message={`Chưa đăng ký loại field "${f.type}" (${f.name})`}
                />
              );
            }
            return (
              <Form.Item
                key={f.name}
                name={[...prefix, f.name]}
                label={f.label}
                tooltip={f.help}
                required={f.required}
                rules={buildRules(f)}
              >
                <Control field={f} />
              </Form.Item>
            );
          }
        }
      })}
    </>
  );
}

'use client';

import { Collapse } from 'antd';
import type { GroupField, TableField as TableFieldConfig } from '@/templates/types';
import { registerBlock, type BlockContext } from './registry';
import { TableField } from './TableField';

function renderGroup(field: GroupField, ctx: BlockContext) {
  const key = field.title;
  return (
    <Collapse
      key={key}
      style={{ marginBottom: 12 }}
      defaultActiveKey={field.defaultOpen === false ? [] : [key]}
      items={[
        {
          key,
          label: field.title,
          // mount sẵn để mọi field luôn đăng ký với Form kể cả khi panel đang đóng
          forceRender: true,
          children: field.fields.map((f, i) => ctx.renderField(f, i)),
        },
      ]}
    />
  );
}

let registered = false;
export function registerBuiltInBlocks(): void {
  if (registered) return;
  registered = true;
  registerBlock('group', renderGroup);
  registerBlock('table', (field: TableFieldConfig) => (
    <TableField key={field.name} field={field} />
  ));
}

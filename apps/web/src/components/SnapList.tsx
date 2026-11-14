'use client';

import { Card, Col, Empty, Row, Tag, Typography } from 'antd';
import Link from 'next/link';
import { MENU_ITEMS } from '@/layout/menu';
import { snaps } from '@/snaps';

/** Danh sách snap của một nhóm (PC hoặc Mobile). */
export function SnapList({ groupKey }: { groupKey: string }) {
  const group = MENU_ITEMS.find((m) => m.key === groupKey);
  if (!group) return null;
  const visible = snaps.filter((s) => s.form.device === group.device);
  return (
    <div style={{ padding: 24, maxWidth: 1100, margin: '0 auto' }}>
      <Typography.Title level={3}>
        {group.icon} Snap {group.label}
      </Typography.Title>
      {visible.length === 0 ? (
        <Empty description="Chưa có snap nào" />
      ) : (
        <Row gutter={[16, 16]}>
          {visible.map(({ form }) => (
            <Col key={form.id} xs={24} sm={12} lg={8}>
              <Link href={`${group.path}/${form.id}`}>
                <Card hoverable>
                  <Card.Meta title={form.name} description={form.description} />
                  <Tag style={{ marginTop: 12 }}>
                    {form.viewport.width}×{form.viewport.height}
                  </Tag>
                </Card>
              </Link>
            </Col>
          ))}
        </Row>
      )}
    </div>
  );
}

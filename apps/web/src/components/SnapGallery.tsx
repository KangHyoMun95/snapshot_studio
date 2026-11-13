'use client';

import { DesktopOutlined, MobileOutlined } from '@ant-design/icons';
import { Card, Col, Empty, Layout, Row, Segmented, Space, Tag, Typography } from 'antd';
import Link from 'next/link';
import { useState } from 'react';
import { UserMenu } from '@/components/UserMenu';
import { snaps } from '@/snaps';

type Filter = 'all' | 'desktop' | 'mobile';

export function SnapGallery() {
  const [filter, setFilter] = useState<Filter>('all');
  const visible = snaps.filter((s) => filter === 'all' || s.form.device === filter);

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center' }}>
        <Typography.Title level={4} style={{ color: '#fff', margin: 0, flex: 1 }}>
          Snapshot Studio
        </Typography.Title>
        <UserMenu />
      </Layout.Header>
      <Layout.Content style={{ padding: 24, maxWidth: 1100, width: '100%', margin: '0 auto' }}>
        <Space style={{ marginBottom: 16 }} wrap>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Chọn snap
          </Typography.Title>
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { label: 'Tất cả', value: 'all' },
              { label: 'PC', value: 'desktop', icon: <DesktopOutlined /> },
              { label: 'Điện thoại', value: 'mobile', icon: <MobileOutlined /> },
            ]}
          />
        </Space>
        {visible.length === 0 ? (
          <Empty description="Không có snap nào" />
        ) : (
          <Row gutter={[16, 16]}>
            {visible.map(({ form }) => (
              <Col key={form.id} xs={24} sm={12} lg={8}>
                <Link href={`/editor/${form.id}`}>
                  <Card hoverable>
                    <Card.Meta
                      avatar={form.device === 'desktop' ? <DesktopOutlined /> : <MobileOutlined />}
                      title={form.name}
                      description={form.description}
                    />
                    <Tag style={{ marginTop: 12 }}>
                      {form.device === 'desktop' ? 'PC' : 'Điện thoại'} · {form.viewport.width}×
                      {form.viewport.height}
                    </Tag>
                  </Card>
                </Link>
              </Col>
            ))}
          </Row>
        )}
      </Layout.Content>
    </Layout>
  );
}

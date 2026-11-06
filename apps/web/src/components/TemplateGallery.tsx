'use client';

import { DesktopOutlined, MobileOutlined } from '@ant-design/icons';
import { Card, Col, Layout, Row, Tag, Typography } from 'antd';
import Link from 'next/link';
import { templates } from '@/templates/registry';

export function TemplateGallery() {
  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Header style={{ display: 'flex', alignItems: 'center' }}>
        <Typography.Title level={4} style={{ color: '#fff', margin: 0 }}>
          Snapshot Studio
        </Typography.Title>
      </Layout.Header>
      <Layout.Content style={{ padding: 24, maxWidth: 1200, width: '100%', margin: '0 auto' }}>
        <Typography.Title level={3}>Chọn template</Typography.Title>
        <Row gutter={[16, 16]}>
          {templates.map((t) => (
            <Col key={t.id} xs={24} sm={12} lg={8}>
              <Link href={`/editor/${t.id}`}>
                <Card hoverable title={t.name} extra={<Tag>v{t.version}</Tag>}>
                  <Typography.Paragraph type="secondary">{t.description}</Typography.Paragraph>
                  <Tag
                    icon={
                      t.viewport.device === 'desktop' ? <DesktopOutlined /> : <MobileOutlined />
                    }
                    color="blue"
                  >
                    {t.viewport.device === 'desktop' ? 'PC' : 'Điện thoại'} · {t.viewport.width}×
                    {t.viewport.height}
                  </Tag>
                </Card>
              </Link>
            </Col>
          ))}
        </Row>
      </Layout.Content>
    </Layout>
  );
}

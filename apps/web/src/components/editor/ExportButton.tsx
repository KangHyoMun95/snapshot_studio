'use client';

import { DownloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Modal, Radio, Slider, Space, Typography } from 'antd';
import { useState } from 'react';
import {
  buildFileName,
  clampQuality,
  computeOutputSize,
  DEFAULT_PIXEL_RATIO,
  DEFAULT_QUALITY,
  downloadBlob,
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportResult,
  exportNodeToImage,
  formatBytes,
  PIXEL_RATIOS,
  type PixelRatio,
  QUALITY_MAX,
  QUALITY_MIN,
} from '@/lib/export-image';

interface Props {
  snapId: string;
  /** Document trong iframe của SnapFrame (kích thước gốc). */
  getDocument: () => Document | null;
}

export function ExportButton({ snapId, getDocument }: Props) {
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [pixelRatio, setPixelRatio] = useState<PixelRatio>(DEFAULT_PIXEL_RATIO);
  const [quality, setQuality] = useState(DEFAULT_QUALITY);
  const [native, setNative] = useState({ width: 0, height: 0 });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExportResult | null>(null);

  const openModal = () => {
    const node = getDocument()?.documentElement;
    setNative({ width: node?.scrollWidth ?? 0, height: node?.scrollHeight ?? 0 });
    setResult(null);
    setOpen(true);
  };

  const size = computeOutputSize(native.width, native.height, pixelRatio);
  const hasQuality = format !== 'png';

  const run = async () => {
    const node = getDocument()?.documentElement;
    if (!node) {
      void message.error('Chưa có preview để xuất');
      return;
    }
    setBusy(true);
    try {
      const res = await exportNodeToImage(node, snapId, { format, pixelRatio, quality });
      downloadBlob(res.blob, res.fileName);
      setResult(res);
    } catch (err) {
      void message.error(err instanceof Error ? err.message : 'Xuất ảnh thất bại');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button type="primary" icon={<DownloadOutlined />} onClick={openModal}>
        Xuất ảnh
      </Button>
      <Modal
        title="Xuất ảnh"
        open={open}
        onCancel={() => setOpen(false)}
        footer={[
          <Button key="close" onClick={() => setOpen(false)}>
            Đóng
          </Button>,
          <Button key="run" type="primary" icon={<DownloadOutlined />} loading={busy} onClick={run}>
            Xuất ảnh
          </Button>,
        ]}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <div>
            <Typography.Text strong>Định dạng</Typography.Text>
            <div>
              <Radio.Group
                value={format}
                onChange={(e) => setFormat(e.target.value as ExportFormat)}
                optionType="button"
                buttonStyle="solid"
                options={(Object.keys(EXPORT_FORMATS) as ExportFormat[]).map((f) => ({
                  value: f,
                  label: EXPORT_FORMATS[f].label,
                }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text strong>Độ phân giải</Typography.Text>
            <div>
              <Radio.Group
                value={pixelRatio}
                onChange={(e) => setPixelRatio(e.target.value as PixelRatio)}
                optionType="button"
                options={PIXEL_RATIOS.map((r) => ({ value: r, label: `${r}x` }))}
              />
            </div>
          </div>
          <div>
            <Typography.Text strong>Chất lượng</Typography.Text>
            <Slider
              min={QUALITY_MIN}
              max={QUALITY_MAX}
              step={0.05}
              value={quality}
              disabled={!hasQuality}
              onChange={(v) => setQuality(clampQuality(v))}
            />
            {!hasQuality && (
              <Typography.Text type="secondary">
                PNG không nén mất dữ liệu nên không có tùy chọn chất lượng.
              </Typography.Text>
            )}
          </div>
          <Typography.Text type="secondary">
            Ảnh xuất: {size.width} × {size.height} px · {buildFileName(snapId, format)}
          </Typography.Text>
          {result && (
            <Alert
              type="success"
              showIcon
              message="Đã xuất ảnh"
              description={`${result.fileName} · ${result.width} × ${result.height} px · ${formatBytes(result.bytes)}`}
            />
          )}
        </Space>
      </Modal>
    </>
  );
}

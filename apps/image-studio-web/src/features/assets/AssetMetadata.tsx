import type { Asset } from '@/lib/api/types';
import { formatBytes, formatDateTime } from '@/lib/utils/format';

const KIND_LABELS: Record<Asset['kind'], string> = {
  original: 'Ảnh gốc',
  intermediate: 'Trung gian',
  mask: 'Mặt nạ',
  reconstruction: 'Tái tạo',
  preview: 'Xem trước',
  export: 'Xuất',
};

export function AssetMetadata({ asset }: { asset: Asset }) {
  const rows: [string, string][] = [
    ['Tên tệp', asset.original_filename],
    ['Loại', KIND_LABELS[asset.kind]],
    ['Định dạng', `${asset.image_format} (${asset.mime_type})`],
    ['Kích thước ảnh', `${asset.width} × ${asset.height} px`],
    ['Dung lượng', formatBytes(asset.file_size)],
    ['Ngày tải lên', formatDateTime(asset.created_at)],
    ['SHA-256', asset.sha256],
    ['Mã ảnh', asset.id],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

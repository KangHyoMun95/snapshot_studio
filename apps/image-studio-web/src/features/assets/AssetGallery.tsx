import { assetContentUrl } from '@/lib/api/assets';
import type { Asset } from '@/lib/api/types';
import { cn } from '@/lib/utils';

interface AssetGalleryProps {
  assets: Asset[];
  selectedId: string | null;
  onSelect: (asset: Asset) => void;
}

export function AssetGallery({ assets, selectedId, onSelect }: AssetGalleryProps) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-3">
      {assets.map((asset) => (
        <li key={asset.id}>
          <button
            type="button"
            aria-pressed={asset.id === selectedId}
            aria-label={`Chọn ảnh ${asset.original_filename}`}
            onClick={() => onSelect(asset)}
            className={cn(
              'block w-full overflow-hidden rounded-md border bg-white text-left',
              asset.id === selectedId
                ? 'border-foreground ring-2 ring-foreground'
                : 'border-border',
            )}
          >
            <img
              src={assetContentUrl(asset)}
              alt=""
              loading="lazy"
              className="aspect-square w-full object-contain bg-muted"
            />
            <span className="block truncate px-2 py-1 text-xs">{asset.original_filename}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

import type { TextRegion } from '@/lib/api/ocr';
import { cn } from '@/lib/utils';
import { confidenceColor, effectiveText, formatConfidence, isCorrected } from './regions';

interface RegionListProps {
  regions: TextRegion[];
  selectedId: string | null;
  onSelect: (regionId: string) => void;
}

export function RegionList({ regions, selectedId, onSelect }: RegionListProps) {
  return (
    <ul aria-label="Các vùng chữ" className="grid max-h-72 gap-1 overflow-auto">
      {regions.map((region) => (
        <li key={region.id}>
          <button
            type="button"
            aria-pressed={region.id === selectedId}
            onClick={() => onSelect(region.id)}
            className={cn(
              'flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left text-sm',
              region.id === selectedId ? 'border-blue-600 bg-blue-50' : 'border-border bg-white',
            )}
          >
            <span className="w-6 shrink-0 text-xs text-muted-foreground">
              {region.reading_order + 1}
            </span>
            <span className="min-w-0 flex-1 truncate">{effectiveText(region)}</span>
            {isCorrected(region) && <span className="text-xs text-blue-700">đã sửa</span>}
            <span
              className="shrink-0 text-xs font-medium"
              style={{ color: confidenceColor(region.recognition_confidence) }}
            >
              {formatConfidence(region.recognition_confidence)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

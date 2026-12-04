import { useEffect, useState } from 'react';
import { TypographyPage } from '@/features/typography/TypographyPage';
import { ReconstructionPage } from '@/features/reconstruction/ReconstructionPage';
import { TextMaskPage } from '@/features/textmask/TextMaskPage';
import { SegmentationPage } from '@/features/segmentation/SegmentationPage';
import { OcrReviewPage } from '@/features/ocr/OcrReviewPage';
import { ProjectDetailPage } from '@/features/projects/ProjectDetailPage';
import { ProjectListPage } from '@/features/projects/ProjectListPage';
import { useHashRoute } from '@/hooks/use-hash-route';
import { checkApiHealth } from '@/lib/api/health';
import { cn } from '@/lib/utils';

const connection = {
  loading: { label: 'Đang kiểm tra kết nối…', color: 'bg-amber-500' },
  ready: { label: 'Đã kết nối máy chủ', color: 'bg-emerald-600' },
  error: { label: 'Không thể kết nối máy chủ', color: 'bg-red-600' },
};

type ConnectionState = keyof typeof connection;

export function App() {
  const [status, setStatus] = useState<ConnectionState>('loading');
  const [attempt, setAttempt] = useState(0);
  const route = useHashRoute();

  useEffect(() => {
    const request = new AbortController();
    const timeout = window.setTimeout(() => {
      request.abort();
      setStatus('error');
    }, 5000);

    async function checkHealth() {
      try {
        const healthy = await checkApiHealth(request.signal);
        if (!request.signal.aborted) {
          setStatus(healthy ? 'ready' : 'error');
        }
      } catch {
        if (!request.signal.aborted) {
          setStatus('error');
        }
      } finally {
        window.clearTimeout(timeout);
      }
    }

    void checkHealth();
    return () => {
      window.clearTimeout(timeout);
      request.abort();
    };
  }, [attempt]);

  return (
    <>
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-6 py-5">
          <h1 className="text-lg font-semibold tracking-tight">Xưởng tái tạo ảnh</h1>
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn('size-2 rounded-full', connection[status].color)}
              />
              {connection[status].label}
            </p>
            {status === 'error' && (
              <button
                type="button"
                className="rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted"
                onClick={() => {
                  setStatus('loading');
                  setAttempt((count) => count + 1);
                }}
              >
                Thử lại
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-10">
        {route.name === 'typography' ? (
          <TypographyPage
            key={`${route.projectId}:${route.assetId}`}
            projectId={route.projectId}
            assetId={route.assetId}
          />
        ) : route.name === 'reconstruct' ? (
          <ReconstructionPage
            key={`${route.projectId}:${route.assetId}`}
            projectId={route.projectId}
            assetId={route.assetId}
          />
        ) : route.name === 'textmask' ? (
          <TextMaskPage
            key={`${route.projectId}:${route.assetId}`}
            projectId={route.projectId}
            assetId={route.assetId}
          />
        ) : route.name === 'segment' ? (
          <SegmentationPage
            key={`${route.projectId}:${route.assetId}`}
            projectId={route.projectId}
            assetId={route.assetId}
          />
        ) : route.name === 'review' ? (
          <OcrReviewPage
            key={`${route.projectId}:${route.assetId}`}
            projectId={route.projectId}
            assetId={route.assetId}
          />
        ) : route.name === 'project' ? (
          <ProjectDetailPage key={route.projectId} projectId={route.projectId} />
        ) : (
          <ProjectListPage />
        )}
      </main>
    </>
  );
}

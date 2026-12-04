import { useCallback, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyMessage, ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { AssetGallery } from '@/features/assets/AssetGallery';
import { AssetMetadata } from '@/features/assets/AssetMetadata';
import { useRequest } from '@/hooks/use-request';
import {
  projectsHref,
  reconstructHref,
  reviewHref,
  segmentHref,
  textMaskHref,
  typographyHref,
} from '@/hooks/use-hash-route';
import { assetContentUrl, deleteAsset, listAssets, uploadImage } from '@/lib/api/assets';
import { errorMessage } from '@/lib/api/client';
import { getProject } from '@/lib/api/projects';
import type { Asset } from '@/lib/api/types';

const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

function Assets({ projectId }: { projectId: string }) {
  const load = useCallback((signal: AbortSignal) => listAssets(projectId, signal), [projectId]);
  const { state, reload } = useRequest(load);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Asset | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadErrors([]);
    const errors: string[] = [];
    let lastUploaded: string | null = null;
    for (const file of Array.from(files)) {
      try {
        lastUploaded = (await uploadImage(projectId, file)).id;
      } catch (failure) {
        errors.push(`${file.name}: ${errorMessage(failure)}`);
      }
    }
    if (fileInput.current) fileInput.current.value = '';
    setUploadErrors(errors);
    if (lastUploaded) setSelectedId(lastUploaded);
    setUploading(false);
    reload();
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteAsset(projectId, pendingDelete.id);
      if (selectedId === pendingDelete.id) setSelectedId(null);
      setDeleteError(null);
    } catch (failure) {
      setDeleteError(errorMessage(failure));
    } finally {
      setDeleting(false);
      setPendingDelete(null);
      reload();
    }
  }

  const assets = state.status === 'success' ? state.data : [];
  const selected = assets.find((asset) => asset.id === selectedId) ?? null;

  return (
    <section aria-labelledby="assets-title" className="mt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 id="assets-title" className="text-lg font-semibold">
          Ảnh
        </h3>
        <label className={`${buttonClass} cursor-pointer`}>
          {uploading ? 'Đang tải lên…' : 'Tải ảnh lên'}
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            disabled={uploading}
            className="sr-only"
            aria-label="Chọn ảnh để tải lên"
            onChange={(event) => void upload(event.target.files)}
          />
        </label>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">Hỗ trợ PNG, JPEG và WebP.</p>

      {uploadErrors.length > 0 && (
        <div className="mb-4 grid gap-2">
          {uploadErrors.map((message) => (
            <ErrorMessage key={message} message={message} />
          ))}
        </div>
      )}
      {deleteError && (
        <div className="mb-4">
          <ErrorMessage message={deleteError} />
        </div>
      )}
      {state.status === 'loading' && <LoadingMessage message="Đang tải danh sách ảnh…" />}
      {state.status === 'error' && (
        <ErrorMessage message={errorMessage(state.error)} onRetry={reload} />
      )}
      {state.status === 'success' &&
        (assets.length === 0 ? (
          <EmptyMessage message="Chưa có ảnh nào. Hãy tải ảnh lên để bắt đầu." />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
            <AssetGallery
              assets={assets}
              selectedId={selectedId}
              onSelect={(a) => setSelectedId(a.id)}
            />
            <aside
              aria-label="Chi tiết ảnh"
              className="rounded-lg border border-border bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
            >
              {selected ? (
                <div className="grid gap-4">
                  <img
                    src={assetContentUrl(selected)}
                    alt={`Xem trước ${selected.original_filename}`}
                    className="max-h-80 w-full rounded-md bg-muted object-contain"
                  />
                  <AssetMetadata asset={selected} />
                  <div className="flex flex-wrap gap-2">
                    <a href={reviewHref(projectId, selected.id)} className={buttonClass}>
                      Rà soát OCR
                    </a>
                    <a href={segmentHref(projectId, selected.id)} className={buttonClass}>
                      Tách nền
                    </a>
                    <a href={textMaskHref(projectId, selected.id)} className={buttonClass}>
                      Mặt nạ chữ
                    </a>
                    <a href={reconstructHref(projectId, selected.id)} className={buttonClass}>
                      Xóa chữ
                    </a>
                    <a href={typographyHref(projectId, selected.id)} className={buttonClass}>
                      Kiểu chữ
                    </a>
                    <button
                      type="button"
                      className={buttonClass}
                      onClick={() => setPendingDelete(selected)}
                    >
                      Xóa ảnh
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Chọn một ảnh để xem chi tiết.</p>
              )}
            </aside>
          </div>
        ))}

      {pendingDelete && (
        <ConfirmDialog
          title="Xóa ảnh?"
          description={`Ảnh "${pendingDelete.original_filename}" sẽ bị xóa vĩnh viễn khỏi dự án.`}
          confirmLabel="Xóa ảnh"
          busy={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </section>
  );
}

export function ProjectDetailPage({ projectId }: { projectId: string }) {
  const load = useCallback((signal: AbortSignal) => getProject(projectId, signal), [projectId]);
  const { state, reload } = useRequest(load);

  return (
    <section aria-labelledby="project-title">
      <a href={projectsHref} className="text-sm text-muted-foreground hover:underline">
        ← Danh sách dự án
      </a>
      {state.status === 'loading' && <LoadingMessage message="Đang tải dự án…" />}
      {state.status === 'error' && (
        <div className="mt-4">
          <ErrorMessage message={errorMessage(state.error)} onRetry={reload} />
        </div>
      )}
      {state.status === 'success' && (
        <>
          <h2 id="project-title" className="mt-2 text-xl font-semibold">
            {state.data.name}
          </h2>
          {state.data.description && (
            <p className="mt-1 text-sm text-muted-foreground">{state.data.description}</p>
          )}
          <Assets projectId={projectId} />
        </>
      )}
    </section>
  );
}

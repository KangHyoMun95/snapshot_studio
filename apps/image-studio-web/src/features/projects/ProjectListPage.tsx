import { useCallback, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyMessage, ErrorMessage, LoadingMessage } from '@/components/ui/StatusMessage';
import { useRequest } from '@/hooks/use-request';
import { projectHref } from '@/hooks/use-hash-route';
import { errorMessage } from '@/lib/api/client';
import { createProject, deleteProject, listProjects, renameProject } from '@/lib/api/projects';
import type { Project } from '@/lib/api/types';
import { formatDateTime } from '@/lib/utils/format';

const inputClass = 'rounded-md border border-border bg-white px-3 py-1.5 text-sm';
const buttonClass =
  'rounded-md border border-border px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:opacity-50';

function CreateProjectForm({ onCreated }: { onCreated: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createProject(name.trim());
      setName('');
      onCreated();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mb-6 flex flex-wrap items-end gap-3">
      <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm font-medium">
        Tên dự án mới
        <input
          className={inputClass}
          value={name}
          maxLength={120}
          required
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <button type="submit" className={buttonClass} disabled={busy || name.trim() === ''}>
        {busy ? 'Đang tạo…' : 'Tạo dự án'}
      </button>
      {error && <ErrorMessage message={error} />}
    </form>
  );
}

function ProjectRow({
  project,
  onChanged,
  onDelete,
}: {
  project: Project;
  onChanged: () => void;
  onDelete: (project: Project) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await renameProject(project.id, name.trim());
      setEditing(false);
      onChanged();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-lg border border-border bg-white p-4">
      {editing ? (
        <form onSubmit={(event) => void save(event)} className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm font-medium">
            Tên dự án
            <input
              className={inputClass}
              value={name}
              maxLength={120}
              required
              autoFocus
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button type="submit" className={buttonClass} disabled={busy || name.trim() === ''}>
            Lưu
          </button>
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setEditing(false);
              setName(project.name);
              setError(null);
            }}
          >
            Hủy
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <a href={projectHref(project.id)} className="font-medium hover:underline">
              {project.name}
            </a>
            <p className="text-xs text-muted-foreground">
              Cập nhật {formatDateTime(project.updated_at)}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={buttonClass} onClick={() => setEditing(true)}>
              Đổi tên
            </button>
            <button
              type="button"
              className={buttonClass}
              aria-label={`Xóa dự án ${project.name}`}
              onClick={() => onDelete(project)}
            >
              Xóa
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <ErrorMessage message={error} />
        </div>
      )}
    </li>
  );
}

export function ProjectListPage() {
  const load = useCallback((signal: AbortSignal) => listProjects(signal), []);
  const { state, reload } = useRequest(load);
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteProject(pendingDelete.id);
      setDeleteError(null);
    } catch (failure) {
      setDeleteError(errorMessage(failure));
    } finally {
      setDeleting(false);
      setPendingDelete(null);
      reload();
    }
  }

  return (
    <section aria-labelledby="projects-title">
      <h2 id="projects-title" className="mb-4 text-xl font-semibold">
        Dự án
      </h2>
      <CreateProjectForm onCreated={reload} />
      {deleteError && (
        <div className="mb-4">
          <ErrorMessage message={deleteError} />
        </div>
      )}
      {state.status === 'loading' && <LoadingMessage message="Đang tải dự án…" />}
      {state.status === 'error' && (
        <ErrorMessage message={errorMessage(state.error)} onRetry={reload} />
      )}
      {state.status === 'success' &&
        (state.data.length === 0 ? (
          <EmptyMessage message="Chưa có dự án nào. Hãy tạo dự án đầu tiên." />
        ) : (
          <ul className="grid gap-3">
            {state.data.map((project) => (
              <ProjectRow
                key={`${project.id}:${project.updated_at}`}
                project={project}
                onChanged={reload}
                onDelete={setPendingDelete}
              />
            ))}
          </ul>
        ))}
      {pendingDelete && (
        <ConfirmDialog
          title="Xóa dự án?"
          description={`Dự án "${pendingDelete.name}" cùng toàn bộ ảnh bên trong sẽ bị xóa vĩnh viễn.`}
          confirmLabel="Xóa dự án"
          busy={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </section>
  );
}

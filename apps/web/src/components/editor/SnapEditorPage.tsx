import { notFound } from 'next/navigation';
import { EditorClient } from '@/components/editor/EditorClient';
import type { MenuConfig } from '@/layout/menu';
import { getSnap } from '@/snaps';

/** Trang editor của một nhóm; `notFound()` nếu snap không tồn tại hoặc thuộc nhóm khác. */
export async function SnapEditorPage({
  group,
  params,
}: {
  group: MenuConfig;
  params: Promise<{ snapId: string }>;
}) {
  const { snapId } = await params;
  const snap = getSnap(snapId);
  if (!snap || snap.form.device !== group.device) notFound();
  return <EditorClient snap={snap} backHref={group.path} />;
}

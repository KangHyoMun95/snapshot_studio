import { notFound } from 'next/navigation';
import { RequireAuth } from '@/components/RequireAuth';
import { EditorClient } from '@/components/editor/EditorClient';
import { getSnap, snaps } from '@/snaps';

export function generateStaticParams() {
  return snaps.map((s) => ({ snapId: s.form.id }));
}

export default async function EditorPage({ params }: { params: Promise<{ snapId: string }> }) {
  const { snapId } = await params;
  const snap = getSnap(snapId);
  if (!snap) notFound();
  return (
    <RequireAuth>
      <EditorClient snap={snap} />
    </RequireAuth>
  );
}

import { notFound } from 'next/navigation';
import { EditorClient } from '@/components/editor/EditorClient';
import { getSnap, snaps } from '@/snaps';

export function generateStaticParams() {
  return snaps.map((s) => ({ snapId: s.form.id }));
}

export default async function EditorPage({ params }: { params: Promise<{ snapId: string }> }) {
  const { snapId } = await params;
  const snap = getSnap(snapId);
  if (!snap) notFound();
  return <EditorClient snap={snap} />;
}

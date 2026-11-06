import { notFound } from 'next/navigation';
import { EditorClient } from '@/components/editor/EditorClient';
import { getTemplate } from '@/templates/registry';

export default async function EditorPage({ params }: { params: Promise<{ templateId: string }> }) {
  const { templateId } = await params;
  if (!getTemplate(templateId)) notFound();
  return <EditorClient templateId={templateId} />;
}

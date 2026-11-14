import { SnapEditorPage } from '@/components/editor/SnapEditorPage';
import { MENU_ITEMS } from '@/layout/menu';
import { snaps } from '@/snaps';

const group = MENU_ITEMS.find((m) => m.key === 'mobile')!;

export function generateStaticParams() {
  return snaps.filter((s) => s.form.device === group.device).map((s) => ({ snapId: s.form.id }));
}

export default function MobileEditorPage({ params }: { params: Promise<{ snapId: string }> }) {
  return <SnapEditorPage group={group} params={params} />;
}

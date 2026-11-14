import { redirect } from 'next/navigation';
import { EmptySnaps } from '@/components/EmptySnaps';
import { menuTree } from '@/snaps';
import { firstSnap } from '@/snaps/menu-tree';

/** Chuyển tới snap đầu tiên theo thứ tự menu; nhóm chưa có snap thì hiện thông báo. */
export default function PCPage() {
  const first = firstSnap(menuTree.desktop);
  if (first) redirect(`/pc/${first.snapId}`);
  return <EmptySnaps />;
}

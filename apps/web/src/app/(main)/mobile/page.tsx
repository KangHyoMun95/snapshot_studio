import { redirect } from 'next/navigation';
import { EmptySnaps } from '@/components/EmptySnaps';
import { menuTree } from '@/snaps';
import { firstSnap } from '@/snaps/menu-tree';

/** Chuyển tới snap đầu tiên theo thứ tự menu; nhóm chưa có snap thì hiện thông báo. */
export default function MobilePage() {
  const first = firstSnap(menuTree.mobile);
  if (first) redirect(`/mobile/${first.snapId}`);
  return <EmptySnaps />;
}

import { apiUrl } from './client';

export async function checkApiHealth(signal: AbortSignal): Promise<boolean> {
  const response = await fetch(new URL('/api/v1/health', apiUrl), { signal });
  if (!response.ok) {
    return false;
  }

  const health: unknown = await response.json();
  return (
    health !== null && typeof health === 'object' && 'status' in health && health.status === 'ok'
  );
}

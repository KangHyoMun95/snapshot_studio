const apiUrl = import.meta.env.VITE_IMAGE_STUDIO_API_URL || 'http://127.0.0.1:8000';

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

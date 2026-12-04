interface StatusMessageProps {
  message: string;
  onRetry?: () => void;
}

export function LoadingMessage({ message }: { message: string }) {
  return (
    <p role="status" className="py-8 text-center text-sm text-muted-foreground">
      {message}
    </p>
  );
}

export function ErrorMessage({ message, onRetry }: StatusMessageProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
    >
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          className="rounded-md border border-red-300 px-2.5 py-1 font-medium hover:bg-red-100"
          onClick={onRetry}
        >
          Thử lại
        </button>
      )}
    </div>
  );
}

export function EmptyMessage({ message }: { message: string }) {
  return (
    <div className="grid min-h-40 place-items-center rounded-lg border border-dashed border-border bg-white p-6 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

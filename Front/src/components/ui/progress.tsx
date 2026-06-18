// src/components/ui/progress.tsx
export function Progress({
  value = 0,
  className = "",
}: { value?: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={`w-full h-2 rounded bg-gray-200 ${className}`}>
      <div
        className="h-2 rounded bg-gray-800 transition-all"
        style={{ width: `${v}%` }}
      />
    </div>
  );
}
export default Progress;

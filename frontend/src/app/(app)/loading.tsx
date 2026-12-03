export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <div className="h-9 w-72 animate-pulse rounded-lg bg-hairline" />
      <div className="h-80 animate-pulse rounded-xl bg-surface ring-1 ring-hairline" />
      <div className="h-56 animate-pulse rounded-xl bg-surface ring-1 ring-hairline" />
    </div>
  );
}

export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <div className="shimmer h-9 w-72 rounded-lg" />
      <div className="shimmer h-80 rounded-xl ring-1 ring-hairline" />
      <div className="shimmer h-56 rounded-xl ring-1 ring-hairline" />
    </div>
  );
}

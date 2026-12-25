export default function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-48 animate-pulse rounded-lg bg-side" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-28 animate-pulse rounded-[10px] border border-line bg-side/60" />)}
      </div>
      <div className="h-72 animate-pulse rounded-[10px] border border-line bg-side/60" />
    </div>
  );
}

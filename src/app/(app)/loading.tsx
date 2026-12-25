export default function Loading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div className="h-12 w-64 animate-pulse rounded-2xl bg-white/60" />
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="glass h-[132px] animate-pulse rounded-[20px]" />)}
      </div>
      <div className="glass h-72 animate-pulse rounded-[20px]" />
    </div>
  );
}

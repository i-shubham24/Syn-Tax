export default function WorkspaceLoading() {
  return (
    <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading screen">
      <div className="space-y-2">
        <div className="h-7 w-48 rounded-xl bg-pos-muted" />
        <div className="h-4 w-96 max-w-full rounded-lg bg-pos-muted/80" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="pos-card h-28 p-4">
            <div className="h-3.5 w-24 rounded bg-pos-muted" />
            <div className="mt-4 h-7 w-28 rounded-lg bg-pos-muted/80" />
          </div>
        ))}
      </div>
      <div className="pos-card h-72 p-5">
        <div className="h-4 w-40 rounded bg-pos-muted" />
        <div className="mt-4 space-y-3">
          <div className="h-10 w-full rounded-xl bg-pos-muted/70" />
          <div className="h-10 w-full rounded-xl bg-pos-muted/70" />
          <div className="h-10 w-3/4 rounded-xl bg-pos-muted/70" />
        </div>
      </div>
    </div>
  );
}

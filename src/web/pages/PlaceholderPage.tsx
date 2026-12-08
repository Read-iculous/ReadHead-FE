/** Shared placeholder for pages landing with later FE tasks (FE-20 router). */
export function PlaceholderPage({ title, note }: { title: string; note: string }) {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Trang này sẽ được hiện thực trong {note}.
      </p>
    </main>
  );
}

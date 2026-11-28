/** Renders `code` spans in agent text as mono. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`)/g)
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('`') && p.endsWith('`') ? (
          <span key={i} className="mono">
            {p.slice(1, -1)}
          </span>
        ) : (
          p
        )
      )}
    </>
  )
}

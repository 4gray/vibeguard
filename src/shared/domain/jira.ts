/** Finds the Jira key in the first text that has one (branch, then title, then description). Invalid patterns return null. */
export function findJiraKey(pattern: string, ...texts: string[]): string | null {
  let re: RegExp
  try {
    re = new RegExp(pattern)
  } catch {
    return null
  }
  for (const t of texts) {
    const m = re.exec(t)
    if (m) return m[0]
  }
  return null
}

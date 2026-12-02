export const githubRepoId = (id: number): string => `github:${id}`
export const isGitHubRepo = (id: string): boolean => /^github:[1-9]\d*$/.test(id)
export const prRepoId = (pr: { key: string }): string => pr.key.slice(0, pr.key.lastIndexOf('#'))

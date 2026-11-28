import type { ConfluencePageInfo, ConfluenceSource, JiraIssue } from '@shared/types'

export interface ConfluencePage extends ConfluencePageInfo {
  /** page body as plain text, decision section first */
  text: string
}

/** Jira and Confluence Cloud, read-only. Cloud REST in real mode, fixtures in demo. */
export interface AtlassianProvider {
  readonly kind: 'cloud' | 'fixture' | 'none'
  whoAmI(): Promise<{ displayName: string; email?: string }>
  /** null when the issue does not exist or is not visible to this account */
  getIssue(key: string, opts?: { acceptanceField?: string }): Promise<JiraIssue | null>
  listPages(src: ConfluenceSource): Promise<ConfluencePage[]>
}

export class AtlassianNotConfigured implements AtlassianProvider {
  readonly kind = 'none' as const
  private fail(): never {
    throw new Error('atlassian-not-configured')
  }
  whoAmI = async () => this.fail()
  getIssue = async () => this.fail()
  listPages = async () => this.fail()
}

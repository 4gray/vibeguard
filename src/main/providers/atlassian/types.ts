import type { ConfluencePageInfo, ConfluenceSource, JiraCreated, JiraIssue, JiraProjectMeta } from '@shared/types'

export interface ConfluencePage extends ConfluencePageInfo {
  /** page body as plain text, decision section first */
  text: string
}

/**
 * Jira and Confluence Cloud. Reads, plus creating a Jira issue the user confirmed.
 * Cloud REST in real mode, fixtures in demo.
 */
export interface AtlassianProvider {
  readonly kind: 'cloud' | 'fixture' | 'none'
  whoAmI(): Promise<{ displayName: string; email?: string }>
  /** null when the issue does not exist or is not visible to this account */
  getIssue(key: string, opts?: { acceptanceField?: string; full?: boolean }): Promise<JiraIssue | null>
  listPages(src: ConfluenceSource): Promise<ConfluencePage[]>
  /** issue types of a project and the create fields of one of them (the wanted one, else the first usable) */
  createMeta(project: string, issueType?: string): Promise<JiraProjectMeta>
  createIssue(fields: Record<string, unknown>): Promise<JiraCreated>
  /** a web link on the issue, e.g. back to the PR */
  addRemoteLink(key: string, url: string, title: string): Promise<void>
  /** null when the board has no active sprint */
  activeSprint(boardId: number): Promise<{ id: number; name: string } | null>
  addToSprint(sprintId: number, key: string): Promise<void>
  /** how many issues match, without reading them */
  countIssues(jql: string): Promise<number>
}

export class AtlassianNotConfigured implements AtlassianProvider {
  readonly kind = 'none' as const
  private fail(): never {
    throw new Error('atlassian-not-configured')
  }
  whoAmI = async () => this.fail()
  getIssue = async () => this.fail()
  listPages = async () => this.fail()
  createMeta = async () => this.fail()
  createIssue = async () => this.fail()
  addRemoteLink = async () => this.fail()
  activeSprint = async () => this.fail()
  addToSprint = async () => this.fail()
  countIssues = async () => this.fail()
}

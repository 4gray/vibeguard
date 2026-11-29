// Subset of Bitbucket Cloud REST 2.0 payloads that VibeGuard reads.

export interface RawPage<T> {
  values: T[]
  next?: string
  page?: number
  pagelen?: number
  size?: number
}

export interface RawUser {
  display_name: string
  uuid: string
  account_id?: string
  nickname?: string
}

export interface RawParticipant {
  user: RawUser
  role: 'PARTICIPANT' | 'REVIEWER'
  approved: boolean
  state: 'approved' | 'changes_requested' | null
}

export interface RawPullRequest {
  id: number
  title: string
  description?: string
  state: 'OPEN' | 'MERGED' | 'DECLINED' | 'SUPERSEDED'
  draft?: boolean
  author: RawUser
  source: { branch: { name: string }; commit: { hash: string }; repository?: { full_name: string } }
  destination: { branch: { name: string }; commit?: { hash: string }; repository?: { full_name: string } }
  participants?: RawParticipant[]
  comment_count?: number
  created_on: string
  updated_on: string
  links: { html: { href: string } }
}

export interface RawDiffStat {
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'merge conflict' | 'local deleted' | 'remote deleted'
  lines_added: number
  lines_removed: number
  old: { path: string } | null
  new: { path: string } | null
}

export interface RawComment {
  id: number
  content: { raw: string }
  user: RawUser
  created_on: string
  deleted?: boolean
  parent?: { id: number }
  inline?: { path: string; to?: number | null; from?: number | null }
  resolution?: { type: string; created_on?: string } | null
}

export interface RawPipelineState {
  name: 'PENDING' | 'READY' | 'IN_PROGRESS' | 'COMPLETED' | 'PAUSED' | 'HALTED' | 'NOT_RUN'
  result?: { name: 'SUCCESSFUL' | 'FAILED' | 'ERROR' | 'STOPPED' | 'EXPIRED' | 'NOT_RUN' | 'SKIPPED' }
  stage?: { name: string }
}

export interface RawPipeline {
  uuid: string
  build_number: number
  state: RawPipelineState
  target: { ref_name?: string; commit?: { hash: string } }
  created_on: string
  completed_on?: string
  duration_in_seconds?: number
}

export interface RawPipelineStep {
  uuid: string
  name: string
  state: RawPipelineState
  started_on?: string
  completed_on?: string
  duration_in_seconds?: number
}

export interface RawBranchRestriction {
  kind: string
  value?: number | null
  pattern?: string
  branch_match_kind?: 'glob' | 'branching_model'
  branch_type?: string
}

/** One entry of /pullrequests/{id}/activity: exactly one of update, approval, comment or changes_requested is set. */
export interface RawActivity {
  update?: {
    date: string
    author?: RawUser
    state?: 'OPEN' | 'MERGED' | 'DECLINED' | 'SUPERSEDED'
    source?: { commit?: { hash: string } }
  }
  approval?: { date: string; user: RawUser }
  changes_requested?: { date: string; user: RawUser }
  comment?: RawComment
}

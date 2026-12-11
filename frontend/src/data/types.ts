/** 工作台的记录、分页结果与操作回执。 */

export type EntryRow = {
  id: number
  status: string
  pending: boolean
  abnormal: boolean
  [field: string]: string | number | boolean
}

export type ModuleMeta = {
  key: string
  name: string
  entity: string
  desc: string
  fields: string[]
  statuses: string[]
  actions: string[]
  actionTargets: Record<string, string>
  hold?: { action: string; source: string; match_field: string; source_status: string; message: string } | null
  metrics: string[]
}

export type PageResult = {
  items: EntryRow[]
  total: number
  page: number
  size: number
}

export type ActionErrorCode =
  | 'storage_write_failed'
  | 'invalid_transition'
  | 'not_found'
  | 'validation_failed'

export type ActionResult = {
  ok: boolean
  message: string
  code?: ActionErrorCode
  /** 动作成功且已落盘后，返回最新的记录行，供界面做单行精确刷新。 */
  row?: EntryRow
  /** 写入被拒绝但操作已在接班页暂存（仅接班单流程使用）。 */
  pending?: boolean
}

export type OverviewResult = {
  cards: { label: string; value: number }[]
  modules: { name: string; created: number; pending: number; abnormal: number }[]
}

import { listRows, refreshRowsFromStorage } from '@/data/local-store'
import {
  applyOp,
  createSheet,
  handoverCsv,
  matchCapture,
  projectSheets,
  reconcileByRef,
  uid,
  nowIso,
  HandoverRuleError,
  type ApplicationInput,
  type HandoverSheet,
  type Op,
  type Reconciliation,
  type SignMode,
} from '@/domain/handover'
import { commitHandoverDB, listHandoverSheets, reloadHandoverDB, subscribeHandover } from '@/data/handover-store'
import type { ActionResult } from '@/data/types'

type ServiceListener = () => void

// 盘点接班单应用服务：
// - committed 为已成功落盘的单据（任何核对/入账只承认这一层）；
// - pending 为写入被拒绝期间产生的操作描述，按顺序重放得到「仅本页可核对」的投影；
// - 存储恢复后 flush 整批重放并原子落盘，操作全部带确定性编号，重复办理至多生效一次。
class HandoverService {
  private committed: HandoverSheet[] = []
  private pending: Op[] = []
  private listeners = new Set<ServiceListener>()
  writeDenied = false
  lastNotice = ''

  constructor() {
    this.committed = listHandoverSheets()
    // 其它标签页成功写入接班单时，刷新已提交层。
    subscribeHandover(() => {
      this.committed = reloadHandoverDB().sheets
      this.emit()
    })
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (event) => {
        if (event.key === 'eco-monitor:entries') {
          refreshRowsFromStorage()
          this.emit()
        }
      })
    }
  }

  subscribe(listener: ServiceListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    this.listeners.forEach((listener) => {
      try {
        listener()
      } catch {
        /* ignore */
      }
    })
  }

  getViewSheets(): HandoverSheet[] {
    return projectSheets(this.committed, this.pending)
  }

  getPendingOps(): Op[] {
    return [...this.pending]
  }

  getPendingCount(): number {
    return this.pending.length
  }

  getHealthText(): string {
    if (this.writeDenied) {
      return '本机存储写入被浏览器拒绝：暂存的实物回执仅在本页可核对，尚未持久化、不生成入账凭证；恢复写入后请点「重试保存」。'
    }
    if (this.pending.length) {
      return `有 ${this.pending.length} 项接班操作待保存，可点「重试保存」补写。`
    }
    return '本机存储正常：盘点接班单、实物回执与入账凭证均已持久化。'
  }

  // 从 localStorage 重新载入（重开页面/手动刷新后也可调用）。
  reload(): void {
    this.committed = reloadHandoverDB().sheets
    this.pending = []
    this.writeDenied = false
    this.emit()
  }

  // 其它标签页或外部脚本写入后同步。
  refreshExternal(): void {
    this.committed = reloadHandoverDB().sheets
    refreshRowsFromStorage()
    this.emit()
  }

  private failRule(error: unknown): ActionResult {
    const message = error instanceof HandoverRuleError ? error.message : error instanceof Error ? error.message : '接班单操作被拒绝'
    return { ok: false, code: 'invalid_transition', message }
  }

  // 把「已提交 + 待办 + 新操作」重放后尝试一次性落盘。
  private dispatch(op: Op, acceptedMessage: string): ActionResult {
    const db = { version: 1 as const, sheets: this.committed.map((s) => JSON.parse(JSON.stringify(s)) as HandoverSheet) }
    try {
      for (const pendingOp of this.pending) {
        applyOp(db, pendingOp)
      }
      applyOp(db, op)
    } catch (error) {
      return this.failRule(error)
    }

    const result = commitHandoverDB(db)
    if (result.ok) {
      this.committed = db.sheets
      this.pending = []
      this.writeDenied = false
      this.lastNotice = acceptedMessage
      this.emit()
      return { ok: true, message: acceptedMessage }
    }

    // 落盘失败：操作进入本会话待办，投影中可核对但不生成凭证。
    this.pending.push(op)
    this.writeDenied = true
    this.lastNotice = result.error.message
    this.emit()
    return {
      ok: false,
      code: 'storage_write_failed',
      pending: true,
      message: `${acceptedMessage}（但浏览器拒绝写入本机存储：该结果暂存于本页，回执可核对、入账凭证暂不生成；存储恢复后请点「重试保存」，同一原号不会重复办成）`,
    }
  }

  submitApplication(input: ApplicationInput): ActionResult {
    const sheetNo = input.sheetNo.trim()
    const captureNo = input.captureNo.trim()
    if (!sheetNo && !captureNo) {
      return { ok: false, code: 'validation_failed', message: '请至少填写原盘点号或原捕获号中的一个' }
    }
    const sheet = createSheet(input)
    const op: Op = { opId: uid('OP-SUBMIT'), type: 'submit-application', sheet }
    return this.dispatch(op, `待分办申请已提交：原号 ${sheet.refNo}，单据 ${sheet.sheetNo}，等待分办（提交时未选择暂管或退回）`)
  }

  approve(refNo: string, mode: SignMode, approver: string): ActionResult {
    const at = nowIso()
    const op: Op = { opId: `OP-APPROVE-${mode}-${refNo}-${at}`, type: 'approve', refNo, mode, approver, at }
    const message = mode === '暂管'
      ? `已批准乙班凭原号 ${refNo} 暂管；请乙班在接班页面签收，原班不能签出退回`
      : `已批准实物退回；请具名原班负责人从原号 ${refNo} 签收实物，乙班当班不能再领暂管`
    return this.dispatch(op, message)
  }

  sign(refNo: string, mode: SignMode, actorName?: string, note?: string): ActionResult {
    const at = nowIso()
    const op: Op = { opId: `OP-SIGN-${mode}-${refNo}-${at}`, type: 'sign', refNo, mode, actorName, note, at }
    const message = mode === '暂管'
      ? `乙班暂管实物回执已办理（原号 ${refNo}），签收结果以持久化为准`
      : `具名原班实物退回回执已办理（原号 ${refNo}），签收结果以持久化为准`
    return this.dispatch(op, message)
  }

  postInventory(refNo: string): ActionResult {
    // 硬约束：正式库存入账只能使用「已成功保存」的昆虫捕获确认结果。
    refreshRowsFromStorage()
    const sheet = this.committed.find((s) => s.refNo === refNo || s.sheetNo === refNo || s.captureNo === refNo)
    if (!sheet) {
      return { ok: false, code: 'not_found', message: `没有找到原号为 ${refNo} 的盘点接班单` }
    }
    const capture = matchCapture(listRows('insect') as Record<string, string | number | boolean>[], sheet.captureNo)
    if (!capture) {
      return { ok: false, code: 'invalid_transition', message: `昆虫诱捕已保存记录中找不到原捕获号 ${sheet.captureNo}，不能入正式库存` }
    }
    if (capture.status !== '已确认') {
      return {
        ok: false,
        code: 'invalid_transition',
        message: `原捕获号 ${capture.code} 的确认结果当前为「${capture.status}」，尚未保存成功的确认不得入正式库存；请先用昆虫工作台「确认记录」并在写入恢复后重试`,
      }
    }
    const at = nowIso()
    const op: Op = { opId: `OP-POST-${refNo}-${at}`, type: 'post-inventory', refNo, at }
    return this.dispatch(op, `原号 ${refNo} 已凭已办成回执与已保存的捕获确认办理正式库存入账`)
  }

  // 存储恢复后重试整批待办；幂等重放，至多办成一次。
  flushPending(): ActionResult {
    if (this.pending.length === 0) {
      return { ok: true, message: '没有待保存的接班操作' }
    }
    const db = { version: 1 as const, sheets: this.committed.map((s) => JSON.parse(JSON.stringify(s)) as HandoverSheet) }
    const replayErrors: string[] = []
    for (const op of this.pending) {
      try {
        applyOp(db, op)
      } catch (error) {
        replayErrors.push(error instanceof Error ? error.message : '重放失败')
      }
    }
    const result = commitHandoverDB(db)
    if (!result.ok) {
      this.writeDenied = true
      this.emit()
      return { ok: false, code: 'storage_write_failed', message: `仍无法写入：${result.error.message}；待办保留，可稍后再试` }
    }
    const count = this.pending.length
    this.committed = db.sheets
    this.pending = []
    this.writeDenied = false
    this.emit()
    return { ok: true, message: `存储已恢复，${count} 项接班操作按原号重试完成，重复请求未重复办成${replayErrors.length ? `；提示：${replayErrors.join('；')}` : ''}` }
  }

  reconcile(query: string): Reconciliation {
    refreshRowsFromStorage()
    const sheets = this.getViewSheets()
    const insectRows = listRows('insect') as Record<string, string | number | boolean>[]
    return reconcileByRef(query, sheets, insectRows)
  }

  exportCsv(): { filename: string; content: string } {
    return handoverCsv(this.getViewSheets())
  }
}

export const handoverService = new HandoverService()

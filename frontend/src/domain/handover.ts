// 盘点接班单：纯领域逻辑（状态机、权限互斥、回执/凭证编号、按原号核对、导出）。
// 不直接访问 localStorage，便于单元测试与跨标签页重放（幂等）。

export const HANDOVER_STORAGE_KEY = 'eco-monitor:handover:v1'

export type Disposition = '' | '暂管' | '退回'
export type SignMode = '暂管' | '退回'
export type ActorRole = 'original' | 'second'

// 待分办 -> 批准暂管 -> 暂管待签收 -> 已暂管（乙班持有）
// 待分办 -> 批准退回 -> 退回待签收 -> 已退回（原班收回）
export type SheetStatus =
  | '待分办'
  | '暂管待签收'
  | '退回待签收'
  | '已暂管'
  | '已退回'

export type ShiftInfo = {
  /** 班组角色：original=原班（具名负责人），second=乙班（实际点数的接班组） */
  role: ActorRole
  /** 班组名称，如「原班」「乙班」 */
  shiftName: string
  /** 具名负责人姓名（原班必须具名） */
  leader: string
  /** 乙班是否已经现场实数（未正式库存签收） */
  counted?: boolean
}

export type Receipt = {
  id: string
  kind: `${SignMode}回执`
  refNo: string
  sheetNo: string
  captureNo: string
  actorRole: ActorRole
  /** 实际签收人姓名 */
  actorName: string
  shiftName: string
  boxCount?: number
  note?: string
  createdAt: string
  /** 是否已经随接班单整体持久化成功；失败时的实物回执为 false（仅本页可核对） */
  persisted: boolean
  opId: string
}

export type Voucher = {
  id: string
  /** 入账凭证号 */
  no: string
  kind: `${SignMode}入账凭证`
  refNo: string
  receiptId: string
  createdAt: string
  persisted: boolean
}

export type InventoryPosting = {
  no: string
  refNo: string
  captureNo: string
  captureId?: number
  captureStatus: string
  postedAt: string
  voucherNo: string
}

export type HistoryEntry = {
  at: string
  kind: string
  text: string
  opId?: string
}

export type HandoverSheet = {
  id: string
  /** 盘点接班单号（原盘点号） */
  sheetNo: string
  /** 原捕获号（对应昆虫诱捕登记编号/诱捕器编号） */
  captureNo: string
  /** 核对用统一原号：优先捕获号，其次盘点号 */
  refNo: string
  boxLabel?: string
  /** 提交待分办申请的接班人 */
  applicant: string
  applicationNote?: string
  /** 提交时未选择处置方式；批准时才落定 */
  disposition: Disposition
  approver?: string
  decidedAt?: string
  original: ShiftInfo
  second: ShiftInfo
  status: SheetStatus
  holder?: string
  receipts: Receipt[]
  vouchers: Voucher[]
  inventoryPosting?: InventoryPosting
  history: HistoryEntry[]
  createdAt: string
  updatedAt: string
  /** 仅视图投影使用：该单当前是否含未落盘的暂存操作 */
  sync?: 'saved' | 'pending'
}

export type HandoverDB = {
  version: 1
  sheets: HandoverSheet[]
}

export type ApplicationInput = {
  sheetNo: string
  captureNo: string
  applicant: string
  note?: string
  boxLabel?: string
  originalShift?: string
  originalLeader?: string
  secondShift?: string
  secondLeader?: string
  boxCount?: number
}

// ---- 操作描述（可重放、可进入失败待办队列）----
export type Op =
  | { opId: string; type: 'submit-application'; sheet: HandoverSheet }
  | { opId: string; type: 'approve'; refNo: string; mode: SignMode; approver: string; at: string }
  | { opId: string; type: 'sign'; refNo: string; mode: SignMode; actorName?: string; note?: string; at: string }
  | { opId: string; type: 'post-inventory'; refNo: string; at: string }

export class HandoverRuleError extends Error {
  code = 'HANDOVER_RULE'
}

let seq = 0
export function uid(prefix: string): string {
  seq += 1
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${Date.now().toString(36)}-${seq.toString(36)}-${rand}`
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function displayTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function canonicalRef(sheetNo: string, captureNo: string): string {
  return captureNo.trim() || sheetNo.trim()
}

export function receiptIdFor(refNo: string, mode: SignMode): string {
  return `RC-${refNo}-${mode}`
}

export function voucherIdFor(refNo: string, mode: SignMode): string {
  return `PZ-${refNo}-${mode}`
}

export function voucherNoFor(refNo: string, mode: SignMode, at: string): string {
  const d = new Date(at)
  const ymd = Number.isNaN(d.getTime())
    ? '00000000'
    : `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const tag = mode === '暂管' ? 'ZG' : 'TH'
  return `PZ-${ymd}-${tag}-${refNo}`
}

export function createSheet(input: ApplicationInput, at: string = nowIso()): HandoverSheet {
  const sheetNo = input.sheetNo.trim() || `PD-${input.captureNo.trim() || uid('NO')}`
  const captureNo = input.captureNo.trim() || (sheetNo.startsWith('PD-') ? sheetNo.slice(3) : sheetNo)
  const refNo = canonicalRef(sheetNo, captureNo)
  const sheet: HandoverSheet = {
    id: uid('HB'),
    sheetNo,
    captureNo,
    refNo,
    boxLabel: input.boxLabel?.trim() || undefined,
    applicant: input.applicant.trim() || '接班人',
    applicationNote: input.note?.trim() || undefined,
    disposition: '',
    original: {
      role: 'original',
      shiftName: input.originalShift?.trim() || '原班',
      leader: input.originalLeader?.trim() || '',
    },
    second: {
      role: 'second',
      shiftName: input.secondShift?.trim() || '乙班',
      leader: input.secondLeader?.trim() || '',
      counted: true,
    },
    status: '待分办',
    receipts: [],
    vouchers: [],
    history: [
      {
        at,
        kind: 'submit',
        text: `接班人「${input.applicant.trim() || '接班人'}」提交原号 ${refNo} 的待分办申请（提交时未选择暂管或退回）`,
      },
    ],
    createdAt: at,
    updatedAt: at,
  }
  return sheet
}

export function findSheetIndex(sheets: HandoverSheet[], ref: string): number {
  const key = ref.trim()
  if (!key) return -1
  return sheets.findIndex(
    (s) => s.refNo === key || s.sheetNo === key || s.captureNo === key || s.id === key,
  )
}

function cloneSheet(sheet: HandoverSheet): HandoverSheet {
  return JSON.parse(JSON.stringify(sheet)) as HandoverSheet
}

// 对一份 DB 顺序应用操作；所有流转幂等（同一操作重放不会重复生成回执/凭证）。
export function applyOp(db: HandoverDB, op: Op): HandoverSheet {
  const sheets = db.sheets
  switch (op.type) {
    case 'submit-application': {
      const existing = sheets.find((s) => s.id === op.sheet.id)
      if (existing) return existing
      const dupRef = sheets.find((s) => s.refNo === op.sheet.refNo)
      if (dupRef) {
        throw new HandoverRuleError(`原号 ${op.sheet.refNo} 的盘点接班单已存在（${dupRef.sheetNo}），不能重复提交`)
      }
      sheets.push(cloneSheet(op.sheet))
      return sheets[sheets.length - 1]
    }
    case 'approve': {
      const idx = findSheetIndex(sheets, op.refNo)
      if (idx < 0) throw new HandoverRuleError(`没有找到原号为 ${op.refNo} 的盘点接班单`)
      const sheet = sheets[idx]
      // 幂等：已批准同一去向
      if (sheet.disposition === op.mode && (sheet.status === `${op.mode}待签收` || sheet.status === `已${op.mode}`)) {
        return sheet
      }
      if (sheet.status !== '待分办' || sheet.disposition !== '') {
        if (sheet.disposition && sheet.disposition !== op.mode) {
          throw new HandoverRuleError(
            op.mode === '暂管'
              ? `该单已批准退回，不能改批乙班暂管；原班须从原号签收实物退回`
              : `该单已批准乙班暂管，不能改批退回；乙班须在接班页面签收暂管`,
          )
        }
        throw new HandoverRuleError(`单据当前状态「${sheet.status}」，不能再次分办`)
      }
      sheet.disposition = op.mode
      sheet.approver = op.approver.trim() || '盘点值班负责人'
      sheet.decidedAt = op.at
      sheet.status = op.mode === '暂管' ? '暂管待签收' : '退回待签收'
      sheet.updatedAt = op.at
      sheet.history.push({
        at: op.at,
        kind: 'approve',
        opId: op.opId,
        text:
          op.mode === '暂管'
            ? `批准乙班凭原号 ${sheet.refNo} 暂管这箱；由乙班在接班页面签收，原班不能签出退回`
            : `批准实物退回；由具名原班负责人从原号 ${sheet.refNo} 签收，乙班当班不能再领暂管`,
      })
      return sheet
    }
    case 'sign': {
      const idx = findSheetIndex(sheets, op.refNo)
      if (idx < 0) throw new HandoverRuleError(`没有找到原号为 ${op.refNo} 的盘点接班单`)
      const sheet = sheets[idx]
      const receiptId = receiptIdFor(sheet.refNo, op.mode)
      const existingReceipt = sheet.receipts.find((r) => r.id === receiptId)
      // 幂等：同一去向的签收已经办成
      if (existingReceipt && (sheet.status === `已${op.mode}` || existingReceipt.persisted)) {
        return sheet
      }
      if (op.mode === '暂管') {
        if (sheet.status === '已退回' || sheet.status === '退回待签收') {
          throw new HandoverRuleError('已批准退回：乙班当班不能再领取暂管')
        }
        if (sheet.status !== '暂管待签收') {
          throw new HandoverRuleError(
            sheet.status === '待分办' ? '尚未批准乙班暂管，不能提前签收（旧接班页不能从临时状态提前签收）' : `单据当前状态「${sheet.status}」，乙班暂管签收尚未到办理环节`,
          )
        }
        const actorName = op.actorName?.trim() || sheet.second.leader || sheet.second.shiftName
        const receipt: Receipt = {
          id: receiptId,
          kind: '暂管回执',
          refNo: sheet.refNo,
          sheetNo: sheet.sheetNo,
          captureNo: sheet.captureNo,
          actorRole: 'second',
          actorName,
          shiftName: sheet.second.shiftName,
          boxCount: undefined,
          note: op.note?.trim() || '乙班已现场实数，凭原号暂管',
          createdAt: op.at,
          persisted: true, // 由持久化管线在落盘成功后确认为 true；失败投影会改写
          opId: op.opId,
        }
        const voucher: Voucher = {
          id: voucherIdFor(sheet.refNo, '暂管'),
          no: voucherNoFor(sheet.refNo, '暂管', op.at),
          kind: '暂管入账凭证',
          refNo: sheet.refNo,
          receiptId: receipt.id,
          createdAt: op.at,
          persisted: true,
        }
        sheet.receipts.push(receipt)
        sheet.vouchers.push(voucher)
        sheet.status = '已暂管'
        sheet.holder = `${sheet.second.shiftName}（${actorName}）暂管持有`
        sheet.updatedAt = op.at
        sheet.history.push({
          at: op.at,
          kind: 'sign',
          opId: op.opId,
          text: `乙班「${sheet.second.shiftName}」签收人 ${actorName} 凭原号 ${sheet.refNo} 签收暂管，实物回执 ${receipt.id}、入账凭证 ${voucher.no} 已随单办理`,
        })
        return sheet
      }
      // 退回签收：必须由具名原班负责人办理
      if (sheet.status === '已暂管' || sheet.status === '暂管待签收') {
        throw new HandoverRuleError('已批准乙班暂管：原班不能签出退回')
      }
      if (sheet.status !== '退回待签收') {
        throw new HandoverRuleError(
          sheet.status === '待分办' ? '尚未批准退回，具名原班不能提前签收实物退回' : `单据当前状态「${sheet.status}」，退回签收尚未到办理环节`,
        )
      }
      const actorName = op.actorName?.trim() || sheet.original.leader || sheet.original.shiftName
      if (!sheet.original.leader && !op.actorName?.trim()) {
        throw new HandoverRuleError('原班尚未登记具名负责人，无法从原号签收实物退回')
      }
      const receipt: Receipt = {
        id: receiptId,
        kind: '退回回执',
        refNo: sheet.refNo,
        sheetNo: sheet.sheetNo,
        captureNo: sheet.captureNo,
        actorRole: 'original',
        actorName,
        shiftName: sheet.original.shiftName,
        note: op.note?.trim() || '具名原班负责人到场核对，确认实物退回',
        createdAt: op.at,
        persisted: true,
        opId: op.opId,
      }
      const voucher: Voucher = {
        id: voucherIdFor(sheet.refNo, '退回'),
        no: voucherNoFor(sheet.refNo, '退回', op.at),
        kind: '退回入账凭证',
        refNo: sheet.refNo,
        receiptId: receipt.id,
        createdAt: op.at,
        persisted: true,
      }
      sheet.receipts.push(receipt)
      sheet.vouchers.push(voucher)
      sheet.status = '已退回'
      sheet.holder = `${sheet.original.shiftName}（${actorName}）已收回实物`
      sheet.updatedAt = op.at
      sheet.history.push({
        at: op.at,
        kind: 'sign',
        opId: op.opId,
        text: `具名原班负责人 ${actorName} 从原号 ${sheet.refNo} 签收实物退回，回执 ${receipt.id}、入账凭证 ${voucher.no} 已随单办理`,
      })
      return sheet
    }
    case 'post-inventory': {
      const idx = findSheetIndex(sheets, op.refNo)
      if (idx < 0) throw new HandoverRuleError(`没有找到原号为 ${op.refNo} 的盘点接班单`)
      const sheet = sheets[idx]
      if (sheet.inventoryPosting) return sheet
      if (sheet.status !== '已暂管' && sheet.status !== '已退回') {
        throw new HandoverRuleError('接班单尚未完成签收，不能办理正式库存入账')
      }
      const latestVoucher = [...sheet.vouchers].reverse()[0]
      if (!latestVoucher) throw new HandoverRuleError('缺少已办成的签收回执与入账凭证，不能入正式库存')
      sheet.inventoryPosting = {
        no: `KC-${sheet.refNo}-${op.at.replace(/[-:T.Z]/g, '').slice(0, 14)}`,
        refNo: sheet.refNo,
        captureNo: sheet.captureNo,
        captureStatus: '已确认',
        postedAt: op.at,
        voucherNo: latestVoucher.no,
      }
      sheet.updatedAt = op.at
      sheet.history.push({
        at: op.at,
        kind: 'post-inventory',
        opId: op.opId,
        text: `凭 ${latestVoucher.no} 按原号 ${sheet.refNo} 办理正式库存入账`,
      })
      return sheet
    }
    default: {
      const exhaustive: never = op
      throw new HandoverRuleError(`未知操作：${String(exhaustive)}`)
    }
  }
}

// 把失败待办重放到已提交 DB 上，得到界面投影；未落盘的签收回执标记 persisted=false，
// 且不展示其入账凭证（失败的登记/签收不得生成入账凭证）。
export function projectSheets(committed: HandoverSheet[], pending: Op[]): HandoverSheet[] {
  const db: HandoverDB = { version: 1, sheets: cloneSheets(committed) }
  for (const op of pending) {
    try {
      applyOp(db, op)
    } catch {
      // 重放冲突时保留已提交状态；flush 时会再次给出明确错误
    }
  }
  const pendingSignIds = new Set(
    pending.filter((op): op is Extract<Op, { type: 'sign' }> => op.type === 'sign').map((op) => receiptIdFor(op.refNo, op.mode)),
  )
  const pendingSubmitIds = new Set(
    pending.filter((op): op is Extract<Op, { type: 'submit-application' }> => op.type === 'submit-application').map((op) => op.sheet.id),
  )
  const touchedRefs = new Set(
    pending.filter((op) => op.type !== 'submit-application').map((op) => op.refNo),
  )
  return db.sheets.map((sheet) => {
    const clone = cloneSheet(sheet)
    const isPending = pendingSubmitIds.has(clone.id) || touchedRefs.has(clone.refNo)
    clone.sync = isPending ? 'pending' : 'saved'
    for (const receipt of clone.receipts) {
      if (pendingSignIds.has(receipt.id)) receipt.persisted = false
    }
    // 只有真正持久化成功的回执才允许保留入账凭证
    clone.vouchers = clone.vouchers.filter((voucher) => {
      const receipt = clone.receipts.find((r) => r.id === voucher.receiptId)
      return !!receipt && receipt.persisted
    })
    if (clone.inventoryPosting && pending.some((op) => op.type === 'post-inventory' && op.refNo === clone.refNo)) {
      // 入账操作本身未落盘：投影中不呈现为已入账
      clone.inventoryPosting = undefined
    }
    return clone
  })
}

function cloneSheets(sheets: HandoverSheet[]): HandoverSheet[] {
  return sheets.map(cloneSheet)
}

export type CaptureRef = {
  id: number
  code: string
  status: string
  durable: boolean
  row: Record<string, string | number | boolean> | null
}

// 按原号在昆虫诱捕已保存记录中核对捕获确认结果（只读已提交存储）。
export function matchCapture(
  insectRows: Record<string, string | number | boolean>[],
  ref: string,
): CaptureRef | null {
  const key = ref.trim()
  if (!key) return null
  const byCode = insectRows.find((row) => String(row['登记编号'] ?? '') === key || String(row['诱捕器编号'] ?? '') === key)
  if (byCode) {
    return { id: Number(byCode.id) || 0, code: key, status: String(byCode.status ?? ''), durable: true, row: byCode }
  }
  const byId = insectRows.find((row) => String(row.id) === key)
  if (byId) {
    return {
      id: Number(byId.id) || 0,
      code: String(byId['登记编号'] ?? byId['诱捕器编号'] ?? key),
      status: String(byId.status ?? ''),
      durable: true,
      row: byId,
    }
  }
  return null
}

export type Reconciliation = {
  query: string
  sheet: HandoverSheet | null
  capture: CaptureRef | null
  captureConfirmed: boolean
  captureSaved: boolean
  holder: string
  completedReceipts: Receipt[]
  pendingReceipts: Receipt[]
  vouchers: Voucher[]
  inventoryReady: boolean
  inventoryPosted: boolean
  conclusion: string
}

export function reconcileByRef(
  query: string,
  sheets: HandoverSheet[],
  insectRows: Record<string, string | number | boolean>[],
): Reconciliation {
  const key = query.trim()
  const sheet = sheets.find((s) => s.refNo === key || s.sheetNo === key || s.captureNo === key) ?? null
  const capture = matchCapture(insectRows, key) ?? (sheet ? matchCapture(insectRows, sheet.captureNo) : null)
  const captureConfirmed = capture?.status === '已确认'
  const completedReceipts = sheet ? sheet.receipts.filter((r) => r.persisted) : []
  const pendingReceipts = sheet ? sheet.receipts.filter((r) => !r.persisted) : []
  const vouchers = sheet ? sheet.vouchers.filter((v) => v.persisted) : []
  const sheetDone = sheet?.status === '已暂管' || sheet?.status === '已退回'
  const inventoryReady = !!sheetDone && completedReceipts.length > 0 && captureConfirmed
  const inventoryPosted = !!sheet?.inventoryPosting
  let holder = '无对应接班单'
  if (sheet) {
    if (sheet.status === '已暂管') holder = `乙班暂管持有（${sheet.holder ?? ''}）`
    else if (sheet.status === '已退回') holder = `原班已收回（${sheet.holder ?? ''}）`
    else if (sheet.status === '暂管待签收') holder = '已批准乙班暂管，待乙班签收'
    else if (sheet.status === '退回待签收') holder = '已批准退回，待具名原班签收'
    else holder = '待分办（尚未指定暂管或退回）'
  }
  const parts: string[] = []
  if (sheet) parts.push(`接班单状态「${sheet.status}」，当前持有：${holder}`)
  if (capture) parts.push(`原捕获号 ${capture.code} 在昆虫诱捕已保存记录中为「${capture.status}」`)
  else parts.push('昆虫诱捕已保存记录中未找到同号捕获')
  if (pendingReceipts.length) parts.push(`有 ${pendingReceipts.length} 份实物回执尚未持久化（可核对但未办成、无凭证）`)
  if (completedReceipts.length) parts.push(`${completedReceipts.length} 份回执已办成`)
  if (inventoryPosted) parts.push(`正式库存已入账（${sheet?.inventoryPosting?.no}）`)
  else if (inventoryReady) parts.push('满足正式库存入账条件')
  else if (sheetDone && !captureConfirmed) parts.push('捕获确认尚未保存成功，不得入正式库存')
  return {
    query: key,
    sheet,
    capture,
    captureConfirmed,
    captureSaved: !!capture,
    holder,
    completedReceipts,
    pendingReceipts,
    vouchers,
    inventoryReady,
    inventoryPosted,
    conclusion: parts.join('；'),
  }
}

function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

// 接班单 / 回执 / 凭证导出（含暂存回执的持久化标记，便于按原号核对）。
export function handoverCsv(sheets: HandoverSheet[]): { filename: string; content: string } {
  const header = [
    '盘点单号', '原捕获号', '原号', '单据状态', '处置方式', '当前持有',
    '接班人', '原班', '原班具名负责人', '乙班', '乙班负责人',
    '回执编号', '回执类型', '签收班组', '签收人', '回执状态', '凭证类型', '凭证号', '入账状态', '更新时间',
  ]
  const lines = [header.map(csvCell).join(',')]
  for (const s of sheets) {
    const receiptRows = s.receipts.length ? s.receipts : [null]
    for (const r of receiptRows) {
      const voucher = r ? s.vouchers.find((v) => v.receiptId === r.id) : undefined
      lines.push([
        s.sheetNo, s.captureNo, s.refNo, s.status, s.disposition || '未选择(待分办)', s.holder ?? '',
        s.applicant, s.original.shiftName, s.original.leader, s.second.shiftName, s.second.leader,
        r?.id ?? '', r?.kind ?? '', r ? (r.actorRole === 'second' ? s.second.shiftName : s.original.shiftName) : '',
        r?.actorName ?? '', r ? (r.persisted ? '已办成(已持久化)' : '保存失败(暂存待重试)') : '',
        voucher?.kind ?? '',
        voucher?.no ?? '', voucher ? (voucher.persisted ? '已生成入账凭证' : '凭证待持久化') : (r?.persisted ? '已生成' : '未生成'),
        displayTime(s.updatedAt),
      ].map(csvCell).join(','))
    }
  }
  return { filename: '盘点接班单.csv', content: `﻿${lines.join('\n')}` }
}

// 兼容外部（如验收脚本）直接写入 localStorage 的异构夹具：尽量归一化到本模型。
export function normalizeSheet(raw: unknown): HandoverSheet | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, any>
  const sheetNo = String(r.sheetNo ?? r.sheet_no ?? r.盘点单号 ?? r.原盘点号 ?? r.no ?? '')
  const captureNo = String(r.captureNo ?? r.capture_no ?? r.捕获号 ?? r.原捕获号 ?? r.登记编号 ?? '')
  const fallbackRef = canonicalRef(sheetNo, captureNo) || sheetNo || captureNo
  const refNo = String(r.refNo ?? r.ref ?? fallbackRef)
  if (!sheetNo && !captureNo && !refNo) return null
  const originalRaw = (r.original ?? r.原班 ?? {}) as Record<string, unknown>
  const secondRaw = (r.second ?? r.乙班 ?? {}) as Record<string, unknown>
  const pick = (obj: Record<string, unknown>, ...keys: string[]) => {
    for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return String(obj[k])
    return ''
  }
  const status = String(r.status ?? r.状态 ?? '待分办') as SheetStatus
  const receipts: Receipt[] = Array.isArray(r.receipts ?? r.回执)
    ? (r.receipts ?? r.回执).map((x: unknown) => normalizeReceipt(x, refNo)).filter((x: Receipt | null): x is Receipt => !!x)
    : []
  const vouchers: Voucher[] = Array.isArray(r.vouchers ?? r.凭证)
    ? (r.vouchers ?? r.凭证).map((x: unknown) => normalizeVoucher(x)).filter((x: Voucher | null): x is Voucher => !!x)
    : []
  return {
    id: String(r.id ?? r._id ?? uid('HB')),
    sheetNo: sheetNo || `PD-${refNo}`,
    captureNo: captureNo || refNo,
    refNo,
    boxLabel: r.boxLabel ?? r.箱号 ?? undefined,
    applicant: String(r.applicant ?? r.接班人 ?? '接班人'),
    applicationNote: r.applicationNote ?? r.备注 ?? undefined,
    disposition: (r.disposition ?? r.处置方式 ?? '') as Disposition,
    approver: r.approver ?? r.批准人 ?? undefined,
    decidedAt: r.decidedAt ?? undefined,
    original: {
      role: 'original',
      shiftName: pick(originalRaw, 'shiftName', 'name', '班组', '班') || String(r.originalShift ?? r.原班名称 ?? '原班'),
      leader: pick(originalRaw, 'leader', '负责人', '具名负责人', 'name') || String(r.originalLeader ?? r.原班负责人 ?? r.具名负责人 ?? ''),
    },
    second: {
      role: 'second',
      shiftName: pick(secondRaw, 'shiftName', 'name', '班组', '班') || String(r.secondShift ?? r.乙班名称 ?? '乙班'),
      leader: pick(secondRaw, 'leader', '负责人', 'name') || String(r.secondLeader ?? r.乙班负责人 ?? ''),
      counted: true,
    },
    status: ['待分办', '暂管待签收', '退回待签收', '已暂管', '已退回'].includes(status) ? status : '待分办',
    holder: r.holder ?? r.持有 ?? undefined,
    receipts,
    vouchers,
    inventoryPosting: (r.inventoryPosting ?? r.库存入账) as InventoryPosting | undefined,
    history: Array.isArray(r.history) ? r.history : [],
    createdAt: String(r.createdAt ?? r.创建时间 ?? nowIso()),
    updatedAt: String(r.updatedAt ?? r.更新时间 ?? r.createdAt ?? nowIso()),
    sync: 'saved',
  }
}

function normalizeReceipt(raw: unknown, refNo: string): Receipt | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, any>
  const kindText = String(r.kind ?? r.类型 ?? r.回执类型 ?? r.receiptKind ?? '')
  const mode: SignMode = String(r.mode ?? r.去向 ?? r.处置方式 ?? (kindText.includes('退回') ? '退回' : kindText.includes('暂管') ? '暂管' : '暂管')) as SignMode
  const roleText = String(r.actorRole ?? r.班组角色 ?? r.签收班组 ?? r.shiftName ?? r.班组 ?? '')
  // 领域规则：暂管回执由乙班签收，退回回执由具名原班签收；显式角色字段优先。
  const actorRole: ActorRole =
    r.actorRole === 'original' || r.actorRole === 'second'
      ? (r.actorRole as ActorRole)
      : roleText.includes('原')
        ? 'original'
        : roleText.includes('乙') || roleText.includes('二')
          ? 'second'
          : mode === '退回'
            ? 'original'
            : 'second'
  return {
    id: String(r.id ?? r.回执编号 ?? receiptIdFor(refNo, mode)),
    kind: (kindText || (mode === '暂管' ? '暂管回执' : '退回回执')) as Receipt['kind'],
    refNo: String(r.refNo ?? r.原号 ?? refNo),
    sheetNo: String(r.sheetNo ?? r.盘点单号 ?? ''),
    captureNo: String(r.captureNo ?? r.捕获号 ?? r.原捕获号 ?? ''),
    actorRole,
    actorName: String(r.actorName ?? r.签收人 ?? r.负责人 ?? r.具名负责人 ?? ''),
    shiftName: String(r.shiftName ?? r.班组 ?? r.签收班组 ?? (actorRole === 'original' ? '原班' : '乙班')),
    createdAt: String(r.createdAt ?? r.时间 ?? r.签收时间 ?? nowIso()),
    persisted: r.persisted !== false && r.持久化 !== false,
    opId: String(r.opId ?? uid('OP')),
  }
}

function normalizeVoucher(raw: unknown): Voucher | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, any>
  return {
    id: String(r.id ?? uid('PZ')),
    no: String(r.no ?? r.凭证号 ?? uid('PZ-NO')),
    kind: (r.kind ?? '入账凭证') as Voucher['kind'],
    refNo: String(r.refNo ?? ''),
    receiptId: String(r.receiptId ?? r.回执编号 ?? ''),
    createdAt: String(r.createdAt ?? nowIso()),
    persisted: r.persisted !== false,
  }
}

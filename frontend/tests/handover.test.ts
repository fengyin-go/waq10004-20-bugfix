import { describe, it, expect, beforeEach } from 'vitest'
import {
  applyOp,
  createSheet,
  projectSheets,
  reconcileByRef,
  handoverCsv,
  normalizeSheet,
  HandoverRuleError,
  type ApplicationInput,
  type HandoverDB,
  type Op,
} from '@/domain/handover'
import { handoverService } from '@/api/handover-service'
import { listEntries, runAction } from '@/api/local-service'
import { resetRows } from '@/data/local-store'
import { MODULES } from '@/data/modules'

const T0 = '2026-12-11T01:00:00.000Z'

function baseInput(over: Partial<ApplicationInput> = {}): ApplicationInput {
  return {
    sheetNo: 'PD-20261211-02',
    captureNo: 'INSE-0002',
    applicant: '接班人',
    originalShift: '原班',
    originalLeader: '周明远',
    secondShift: '乙班',
    secondLeader: '陈乙',
    ...over,
  }
}

function submitOp(input = baseInput()): Op {
  return { opId: 'op-submit', type: 'submit-application', sheet: createSheet(input, T0) }
}

function dbWith(...ops: Op[]): HandoverDB {
  const db: HandoverDB = { version: 1, sheets: [] }
  for (const op of ops) applyOp(db, op)
  return db
}

describe('盘点接班单领域状态机', () => {
  it('提交申请默认待分办且不带处置选择', () => {
    const sheet = createSheet(baseInput(), T0)
    expect(sheet.status).toBe('待分办')
    expect(sheet.disposition).toBe('')
    expect(sheet.refNo).toBe('INSE-0002')
    expect(sheet.original.leader).toBe('周明远')
    expect(sheet.second.shiftName).toBe('乙班')
  })

  it('批准乙班暂管后只能由乙班签收，原班退回被拒', () => {
    const db = dbWith(
      submitOp(),
      { opId: 'op-approve-zg', type: 'approve', refNo: 'INSE-0002', mode: '暂管', approver: '值班负责人', at: T0 },
    )
    const sheet = db.sheets[0]
    expect(sheet.status).toBe('暂管待签收')
    expect(sheet.disposition).toBe('暂管')

    expect(() =>
      applyOp(db, { opId: 'op-bad-return', type: 'sign', refNo: 'INSE-0002', mode: '退回', at: T0 }),
    ).toThrow(HandoverRuleError)

    applyOp(db, { opId: 'op-sign-zg', type: 'sign', refNo: 'INSE-0002', mode: '暂管', at: T0 })
    expect(db.sheets[0].status).toBe('已暂管')
    expect(db.sheets[0].holder).toContain('乙班')
    expect(db.sheets[0].receipts).toHaveLength(1)
    expect(db.sheets[0].receipts[0].kind).toBe('暂管回执')
    expect(db.sheets[0].receipts[0].actorName).toBe('陈乙')
    expect(db.sheets[0].vouchers).toHaveLength(1)
    expect(db.sheets[0].vouchers[0].kind).toBe('暂管入账凭证')

    // 已暂管后原班仍不能签退回
    expect(() =>
      applyOp(db, { opId: 'op-late-return', type: 'sign', refNo: 'INSE-0002', mode: '退回', at: T0 }),
    ).toThrow(/原班不能签出退回/)
  })

  it('批准退回后由具名原班签收，乙班不能再领暂管', () => {
    const db = dbWith(
      submitOp(),
      { opId: 'op-approve-th', type: 'approve', refNo: 'PD-20261211-02', mode: '退回', approver: '值班负责人', at: T0 },
    )
    expect(db.sheets[0].status).toBe('退回待签收')

    expect(() =>
      applyOp(db, { opId: 'op-bad-custody', type: 'sign', refNo: 'PD-20261211-02', mode: '暂管', at: T0 }),
    ).toThrow(/乙班当班不能再领取暂管/)

    applyOp(db, { opId: 'op-sign-th', type: 'sign', refNo: 'PD-20261211-02', mode: '退回', at: T0 })
    const sheet = db.sheets[0]
    expect(sheet.status).toBe('已退回')
    expect(sheet.receipts[0].actorRole).toBe('original')
    expect(sheet.receipts[0].actorName).toBe('周明远')
    expect(sheet.holder).toContain('原班')
    expect(sheet.vouchers[0].no).toContain('TH')
  })

  it('未分办时任何签收都被拒绝（旧页面不能从临时状态提前签收）', () => {
    const db = dbWith(submitOp())
    expect(() => applyOp(db, { opId: 'x1', type: 'sign', refNo: 'INSE-0002', mode: '暂管', at: T0 })).toThrow(/尚未批准/)
    expect(() => applyOp(db, { opId: 'x2', type: 'sign', refNo: 'INSE-0002', mode: '退回', at: T0 })).toThrow(/尚未批准/)
    expect(() =>
      applyOp(db, { opId: 'x3', type: 'approve', refNo: 'INSE-0002', mode: '暂管', approver: 'a', at: T0 },),
    ).not.toThrow()
  })

  it('同一签收操作重放幂等：回执与凭证只生成一份', () => {
    const signOp: Op = { opId: 'op-sign-zg', type: 'sign', refNo: 'INSE-0002', mode: '暂管', at: T0 }
    const db = dbWith(
      submitOp(),
      { opId: 'op-approve-zg', type: 'approve', refNo: 'INSE-0002', mode: '暂管', approver: 'a', at: T0 },
      signOp,
      signOp,
    )
    expect(db.sheets[0].receipts).toHaveLength(1)
    expect(db.sheets[0].vouchers).toHaveLength(1)
  })

  it('写入失败投影：待办重放可见实物回执，但标记未持久化且不生成凭证', () => {
    const pending: Op[] = [
      submitOp(),
      { opId: 'op-approve-zg', type: 'approve', refNo: 'INSE-0002', mode: '暂管', approver: 'a', at: T0 },
      { opId: 'op-sign-zg', type: 'sign', refNo: 'INSE-0002', mode: '暂管', at: T0 },
    ]
    const projected = projectSheets([], pending)
    expect(projected).toHaveLength(1)
    const sheet = projected[0]
    expect(sheet.status).toBe('已暂管')
    expect(sheet.sync).toBe('pending')
    expect(sheet.receipts[0].persisted).toBe(false)
    expect(sheet.vouchers).toHaveLength(0)
  })

  it('按原号核对能区分捕获确认与回执办成情况', () => {
    MODULES.forEach((m) => resetRows(m.key))
    const db = dbWith(
      submitOp(),
      { opId: 'op-approve-th', type: 'approve', refNo: 'INSE-0002', mode: '退回', approver: 'a', at: T0 },
      { opId: 'op-sign-th', type: 'sign', refNo: 'INSE-0002', mode: '退回', at: T0 },
    )
    const recon = reconcileByRef('INSE-0002', db.sheets, listEntries('insect').items as any)
    // seed 的 INSE-0002 是待确认
    expect(recon.capture?.status).toBe('待确认')
    expect(recon.captureConfirmed).toBe(false)
    expect(recon.sheet?.status).toBe('已退回')
    expect(recon.completedReceipts).toHaveLength(1)
    expect(recon.inventoryReady).toBe(false)
    expect(recon.conclusion).toContain('不得入正式库存')

    // 把 INSE-0002 确认成功后再核对
    const result = runAction('insect', 2, '确认记录')
    expect(result.ok).toBe(true)
    const recon2 = reconcileByRef('INSE-0002', db.sheets, listEntries('insect').items as any)
    expect(recon2.captureConfirmed).toBe(true)
    expect(recon2.inventoryReady).toBe(true)
  })

  it('CSV 导出包含原号、回执状态与凭证列', () => {
    const db = dbWith(
      submitOp(),
      { opId: 'a', type: 'approve', refNo: 'INSE-0002', mode: '暂管', approver: 'a', at: T0 },
      { opId: 's', type: 'sign', refNo: 'INSE-0002', mode: '暂管', at: T0 },
    )
    const { content } = handoverCsv(db.sheets)
    expect(content).toContain('INSE-0002')
    expect(content).toContain('暂管回执')
    expect(content).toContain('已办成(已持久化)')
    expect(content).toContain('暂管入账凭证')
  })

  it('normalizeSheet 兼容中文异构夹具', () => {
    const sheet = normalizeSheet({
      盘点单号: 'PD-X-1',
      捕获号: 'INSE-X-1',
      接班人: '小李',
      原班: { 班组: '原班', 具名负责人: '王原' },
      乙班: { 班组: '乙班', 负责人: '赵乙' },
      状态: '退回待签收',
      处置方式: '退回',
      回执: [{ 回执编号: 'RC-X', 类型: '退回回执', 签收人: '王原', 持久化: true }],
    })
    expect(sheet).not.toBeNull()
    expect(sheet?.refNo).toBe('INSE-X-1')
    expect(sheet?.original.leader).toBe('王原')
    expect(sheet?.status).toBe('退回待签收')
    expect(sheet?.receipts[0].actorRole).toBe('original')
  })
})

describe('HandoverService（node 内存持久化）', () => {
  beforeEach(() => {
    handoverService.reload()
  })

  it('完整暂管链路：申请→批准→乙班签收→核对→入账', () => {
    MODULES.forEach((m) => resetRows(m.key))
    const submit = handoverService.submitApplication(baseInput())
    expect(submit.ok).toBe(true)
    const sheets = handoverService.getViewSheets()
    expect(sheets[0].status).toBe('待分办')

    expect(handoverService.approve('INSE-0002', '暂管', '负责人').ok).toBe(true)
    expect(handoverService.sign('INSE-0002', '暂管').ok).toBe(true)
    const after = handoverService.getViewSheets()[0]
    expect(after.status).toBe('已暂管')
    expect(after.receipts[0].persisted).toBe(true)
    expect(after.vouchers).toHaveLength(1)

    // INSE-0002 seed 为待确认，入账被服务层拒绝
    const blocked = handoverService.postInventory('INSE-0002')
    expect(blocked.ok).toBe(false)
    expect(blocked.message).toContain('尚未保存成功')

    // 确认捕获后入账成功
    expect(runAction('insect', 2, '确认记录').ok).toBe(true)
    const posted = handoverService.postInventory('INSE-0002')
    expect(posted.ok).toBe(true)
    expect(handoverService.getViewSheets()[0].inventoryPosting).toBeTruthy()
  })

  it('退回链路中乙班暂管按钮对应的服务操作被拒', () => {
    handoverService.submitApplication(baseInput({ sheetNo: 'PD-TH-1', captureNo: 'INSE-TH-1' }))
    handoverService.approve('INSE-TH-1', '退回', '负责人')
    const bad = handoverService.sign('INSE-TH-1', '暂管')
    expect(bad.ok).toBe(false)
    expect(bad.message).toContain('乙班当班不能再领取暂管')
    const ok = handoverService.sign('INSE-TH-1', '退回')
    expect(ok.ok).toBe(true)
    expect(handoverService.getViewSheets()[0].status).toBe('已退回')
  })
})

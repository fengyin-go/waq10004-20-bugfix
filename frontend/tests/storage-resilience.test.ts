import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// 用可切换拒绝写入的假 localStorage，验证「落盘成功才提交缓存」与接班待办重试幂等。
class FakeStorage {
  data = new Map<string, string>()
  fail = false

  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null
  }

  setItem(key: string, value: string): void {
    if (this.fail) {
      const error = new Error("Failed to execute 'setItem' on 'Storage': quota exceeded") as Error & { name: string }
      error.name = 'QuotaExceededError'
      throw error
    }
    this.data.set(key, String(value))
  }

  removeItem(key: string): void {
    this.data.delete(key)
  }
}

describe('本地存储写入失败的一致性', () => {
  let storage: FakeStorage
  let originalWindow: unknown

  beforeEach(() => {
    storage = new FakeStorage()
    originalWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as unknown as { window: unknown }).window = {
      localStorage: storage,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }
    vi.resetModules()
  })

  afterEach(() => {
    ;(globalThis as { window?: unknown }).window = originalWindow as never
    vi.resetModules()
  })

  it('entries：setItem 抛错时缓存不前进，列表与原始存储都仍是旧状态，恢复后可写', async () => {
    const store = await import('@/data/local-store')
    const oldRow = { id: 2, status: '待确认', pending: true, abnormal: true }
    store.saveRows('insect', [oldRow])
    expect(JSON.parse(storage.getItem('eco-monitor:entries')!).insect[0].status).toBe('待确认')

    const confirmed = { ...oldRow, status: '已确认', pending: false, abnormal: false }
    storage.fail = true
    expect(() => store.saveRows('insect', [confirmed])).toThrow(store.StorageWriteError)

    // 内存缓存未被临时状态污染
    expect(store.listRows('insect')[0].status).toBe('待确认')
    // 浏览器里的原始数据也没有被改写
    const raw = JSON.parse(storage.getItem('eco-monitor:entries')!)
    expect(raw.insect[0].status).toBe('待确认')

    storage.fail = false
    store.saveRows('insect', [confirmed])
    expect(store.listRows('insect')[0].status).toBe('已确认')
    expect(JSON.parse(storage.getItem('eco-monitor:entries')!).insect[0].status).toBe('已确认')
  })

  it('runAction 在拒绝写入时返回确认失败且不谎报成功', async () => {
    const service = await import('@/api/local-service')
    const store = await import('@/data/local-store')
    store.saveRows('insect', [
      { id: 2, status: '待确认', pending: true, abnormal: true },
    ])
    storage.fail = true
    const result = service.runAction('insect', 2, '确认记录')
    expect(result.ok).toBe(false)
    expect(result.code).toBe('storage_write_failed')
    expect(result.message).toContain('确认失败')
    expect(store.listRows('insect')[0].status).toBe('待确认')
  })

  it('接班签收写入失败：回执仅暂存可核对且无凭证；恢复后重试只办成一次，重开仍一致', async () => {
    const serviceModule = await import('@/api/handover-service')
    const svc = serviceModule.handoverService

    const input = {
      sheetNo: 'PD-20261211-02',
      captureNo: 'INSE-0002',
      applicant: '接班人',
      originalShift: '原班',
      originalLeader: '周明远',
      secondShift: '乙班',
      secondLeader: '陈乙',
    }
    expect(svc.submitApplication(input).ok).toBe(true)
    expect(svc.approve('INSE-0002', '暂管', '值班负责人').ok).toBe(true)

    storage.fail = true
    const signResult = svc.sign('INSE-0002', '暂管', '陈乙')
    expect(signResult.ok).toBe(false)
    expect(signResult.pending).toBe(true)

    // 投影：流程已走到已暂管，实物回执可见但标记未持久化，且没有入账凭证
    const pendingView = svc.getViewSheets()[0]
    expect(pendingView.status).toBe('已暂管')
    expect(pendingView.receipts).toHaveLength(1)
    expect(pendingView.receipts[0].persisted).toBe(false)
    expect(pendingView.vouchers).toHaveLength(0)
    expect(svc.getPendingCount()).toBe(1)

    // 已提交存储停在「暂管待签收」
    const rawMid = JSON.parse(storage.getItem('eco-monitor:handover:v1')!)
    expect(rawMid.sheets[0].status).toBe('暂管待签收')
    expect(rawMid.sheets[0].receipts).toHaveLength(0)

    // 仍拒绝时重试不会成功，待办保留
    expect(svc.flushPending().ok).toBe(false)
    expect(svc.getPendingCount()).toBe(1)

    // 恢复写入后重试
    storage.fail = false
    const flush = svc.flushPending()
    expect(flush.ok).toBe(true)
    const done = svc.getViewSheets()[0]
    expect(done.status).toBe('已暂管')
    expect(done.receipts).toHaveLength(1)
    expect(done.receipts[0].persisted).toBe(true)
    expect(done.vouchers).toHaveLength(1)
    expect(done.vouchers[0].no).toContain('ZG')

    // 再次重试幂等：不产生第二份回执/凭证
    expect(svc.flushPending().ok).toBe(true)
    expect(svc.getViewSheets()[0].receipts).toHaveLength(1)
    expect(svc.getViewSheets()[0].vouchers).toHaveLength(1)

    // 模拟刷新/重开页面：新模块实例从同一 localStorage 读取
    vi.resetModules()
    const reopened = (await import('@/api/handover-service')).handoverService
    const sheet = reopened.getViewSheets()[0]
    expect(sheet.status).toBe('已暂管')
    expect(sheet.receipts).toHaveLength(1)
    expect(sheet.vouchers).toHaveLength(1)
    expect(sheet.receipts[0].actorName).toBe('陈乙')
  })
})

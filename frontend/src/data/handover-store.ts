import { HANDOVER_STORAGE_KEY, normalizeSheet, type HandoverDB, type HandoverSheet } from '@/domain/handover'
import { StorageWriteError, hasLocalStorage } from './local-store'

// 盘点接班单独立存储键，避免每次确认昆虫记录都重写 3000 行的 entries 大对象。
let cache: HandoverDB | null = null

type ChangeListener = () => void
const listeners = new Set<ChangeListener>()

export function subscribeHandover(listener: ChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function emitHandoverChange(): void {
  listeners.forEach((listener) => {
    try {
      listener()
    } catch {
      /* 监听异常不影响存储层 */
    }
  })
}

function emptyDB(): HandoverDB {
  return { version: 1, sheets: [] }
}

function readDB(): HandoverDB {
  if (!hasLocalStorage()) return emptyDB()
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(HANDOVER_STORAGE_KEY)
  } catch {
    return emptyDB()
  }
  if (!raw) {
    try {
      window.localStorage.setItem(HANDOVER_STORAGE_KEY, JSON.stringify(emptyDB()))
    } catch {
      /* 拒绝写入时返回空库，业务层走暂存/失败提示 */
    }
    return emptyDB()
  }
  try {
    const parsed = JSON.parse(raw) as Partial<HandoverDB> | HandoverSheet[]
    const rawSheets = Array.isArray(parsed) ? parsed : Array.isArray(parsed.sheets) ? parsed.sheets : []
    const sheets = rawSheets
      .map((item) => normalizeSheet(item))
      .filter((sheet): sheet is HandoverSheet => !!sheet)
    return { version: 1, sheets }
  } catch {
    return emptyDB()
  }
}

export function loadHandoverDB(): HandoverDB {
  if (cache === null) cache = readDB()
  return cache
}

export function listHandoverSheets(): HandoverSheet[] {
  return loadHandoverDB().sheets
}

// 其它标签页写入后，从 localStorage 重新读取已提交内容。
export function reloadHandoverDB(): HandoverDB {
  cache = readDB()
  return cache
}

export type CommitResult = { ok: true } | { ok: false; error: StorageWriteError }

// 先序列化、再落盘；成功后才提交缓存并广播。
export function commitHandoverDB(db: HandoverDB): CommitResult {
  let serialized: string
  try {
    serialized = JSON.stringify(db)
  } catch (error) {
    return { ok: false, error: new StorageWriteError('接班单数据无法序列化，保存未完成', error) }
  }
  if (hasLocalStorage()) {
    try {
      window.localStorage.setItem(HANDOVER_STORAGE_KEY, serialized)
    } catch (error) {
      return { ok: false, error: new StorageWriteError('浏览器拒绝写入本机盘点库存存储，接班单尚未持久化', error) }
    }
  }
  cache = db
  emitHandoverChange()
  return { ok: true }
}

export function handoverStorageKey(): string {
  return HANDOVER_STORAGE_KEY
}

// 其它标签页成功写入接班单后，本页重新读取已提交层并广播，
// 保证「旧接班页」不会停留在过期的临时状态。
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === HANDOVER_STORAGE_KEY) {
      cache = readDB()
      emitHandoverChange()
    }
  })
}

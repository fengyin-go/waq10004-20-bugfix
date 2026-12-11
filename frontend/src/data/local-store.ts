import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
const STORAGE_KEY = 'eco-monitor:entries'

// 写入被浏览器拒绝（配额耗尽、隐私模式、安全策略等）时抛出。
// 关键约定：只有 setItem 真正成功后才提交内存缓存，
// 这样任何读入口（列表 / 导出 / 接班单核对）都只会看到「上次已保存」的状态，
// 不会把未落盘的临时状态当成已确认。
export class StorageWriteError extends Error {
  readonly code = 'STORAGE_WRITE_FAILED' as const
  readonly causeError?: unknown

  constructor(message: string, causeError?: unknown) {
    super(message)
    this.name = 'StorageWriteError'
    this.causeError = causeError
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (!hasLocalStorage()) {
    return fallback
  }
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return fallback
  }
  if (!raw) {
    // 首次打开：尝试播种示例数据；写入被拒绝时退化为内存种子，不阻断页面。
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    } catch {
      /* 浏览器拒绝写入：本次会话使用种子数据，保存动作会走失败提示 */
    }
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback))
    } catch {
      /* 同上 */
    }
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

type RowsChangeListener = (key: string) => void
const listeners = new Set<RowsChangeListener>()

export function onRowsChange(listener: RowsChangeListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emitRowsChange(key: string): void {
  listeners.forEach((listener) => {
    try {
      listener(key)
    } catch {
      /* 监听方异常不影响数据层 */
    }
  })
}

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    cache = readStorage()
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

// 从 localStorage 重新读取（用于其它标签页写入后的 storage 事件同步）。
// 无浏览器环境（单元测试）下保留内存缓存，避免把刚写入的状态重置回种子。
export function refreshRowsFromStorage(): Record<string, EntryRow[]> {
  if (!hasLocalStorage()) {
    return allRows()
  }
  cache = readStorage()
  return cache
}

// 先序列化、再落盘，落盘成功后才更新内存缓存。
export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  let serialized: string
  try {
    serialized = JSON.stringify(next)
  } catch (error) {
    throw new StorageWriteError('本机数据无法序列化，保存未完成', error)
  }
  if (hasLocalStorage()) {
    try {
      window.localStorage.setItem(STORAGE_KEY, serialized)
    } catch (error) {
      throw new StorageWriteError('浏览器拒绝写入本机存储，数据尚未保存', error)
    }
  }
  cache = next
  emitRowsChange(key)
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

// 探测当前是否允许写入（供界面显示存储健康状态）。
export function probeStorageWritable(): boolean {
  if (!hasLocalStorage()) return false
  const probeKey = 'eco-monitor:write-probe'
  try {
    window.localStorage.setItem(probeKey, '1')
    window.localStorage.removeItem(probeKey)
    return true
  } catch {
    return false
  }
}

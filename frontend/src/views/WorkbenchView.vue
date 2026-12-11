<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="String(row.id)"
          v-memo="[row]"
          :data-testid="`row-${row.id}`"
          :data-status="String(row.status)"
        >
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <RouterLink
              v-if="meta.key === 'insect'"
              class="link handover-entry"
              :to="`/handover?capture=${encodeURIComponent(String(row['登记编号'] ?? row.id))}`"
              :data-testid="`handover-entry-${row.id}`"
            >
              盘点接班
            </RouterLink>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot" data-testid="workbench-footer">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <FeedbackBar />
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { clearFeedback, setFeedback } from '@/api/feedback'
import { refreshRowsFromStorage, storageKey } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import FeedbackBar from './components/FeedbackBar.vue'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  clearFeedback()
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    setFeedback(error instanceof Error ? error.message : '导出失败', 'error')
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  clearFeedback()
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  clearFeedback()
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
    setFeedback(result.message || `${meta.entity}已登记`, 'success')
  } catch (error) {
    setFeedback(error instanceof Error ? error.message : '登记失败', 'error')
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  clearFeedback()
  const result = await applyAction(meta.key, Number(row.id), action)
  if (result.ok && result.row) {
    // 单行精确替换：只有被操作的那一行失效 v-memo，3000 行表格不整体重建 DOM。
    // 落盘已在服务层同步完成，界面随即与已提交状态一致。
    const index = rows.value.findIndex((item) => Number(item.id) === Number(row.id))
    if (index >= 0) {
      rows.value[index] = result.row
    }
    setFeedback(result.message, 'success')
    return
  }
  // 写入失败：数据层保留上次已提交状态，这里再从存储核对一次，保证屏幕/导出/重开一致。
  setFeedback(result.message || '操作失败', 'error')
  await reload()
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) {
      setFeedback(error instanceof Error ? error.message : '业务列表读取失败', 'error')
    }
  }
}

function onExternalStorage(event: StorageEvent) {
  if (event.key === storageKey()) {
    refreshRowsFromStorage()
    void reload()
  }
}

onMounted(() => {
  void reload()
  window.addEventListener('storage', onExternalStorage)
})

onBeforeUnmount(() => {
  window.removeEventListener('storage', onExternalStorage)
})
</script>

<style scoped>
.handover-entry {
  margin-left: 4px;
  font-size: 12px;
  white-space: nowrap;
  color: #7a4d00;
}
</style>

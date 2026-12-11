<template>
  <section class="page handover-page" data-testid="handover-page">
    <header class="page-head">
      <div>
        <h2>盘点接班单</h2>
        <p class="page-desc">
          接班人以盘点接班单办理实收：按原盘点号提交「待分办」申请（提交前可不选暂管或退回）；批准乙班暂管后由乙班在接班页面签收，
          原班不能签出退回；批准退回后由具名原班负责人从原号签收实物，乙班当班不能再领暂管。浏览器拒绝写入时，两个班组的实物回执仍可按原号核对；
          恢复写入后重试，失败时的登记和签收不生成入账凭证。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" data-testid="export-handover" type="button" @click="exportHandover">导出接班单与回执</button>
        <button class="btn ghost" data-testid="seed-demo" type="button" @click="loadDemo">载入两班待确认示例单</button>
        <button class="btn primary" data-testid="new-sheet" type="button" @click="showForm = !showForm">
          {{ showForm ? '收起申请表' : '提交待分办申请' }}
        </button>
      </div>
    </header>

    <div class="ho-banner" :data-state="service.writeDenied ? 'denied' : 'ok'" data-testid="storage-banner" role="status">
      <span class="ho-banner-dot" aria-hidden="true"></span>
      <span class="ho-banner-text" data-testid="storage-status-text">{{ healthText }}</span>
      <button
        v-if="pendingCount > 0"
        class="btn primary ho-flush"
        data-testid="flush-pending"
        type="button"
        @click="flushPending"
      >
        重试保存（{{ pendingCount }} 项）
      </button>
      <button v-else class="btn ghost ho-flush" data-testid="check-storage" type="button" @click="checkStorage">
        检测本机写入
      </button>
    </div>

    <div v-if="notice.message" class="ho-notice" :class="`notice-${notice.kind}`" data-testid="handover-feedback" role="status" aria-live="polite">
      {{ notice.message }}
    </div>

    <form class="ho-reconcile" @submit.prevent="runReconcile">
      <label class="ho-reconcile-label">
        <span>按原号核对谁持有、哪份回执已办成</span>
        <input v-model="query" data-testid="reconcile-input" placeholder="输入原盘点号 / 原捕获号，如 INSE-0002" />
      </label>
      <button class="btn primary" data-testid="reconcile-query" type="submit">核对</button>
      <button class="btn ghost" data-testid="reconcile-clear" type="button" @click="clearReconcile">清空</button>
    </form>

    <div v-if="reconciliation" class="ho-reconcile-result" data-testid="reconcile-result">
      <p class="ho-conclusion" data-testid="reconcile-conclusion">{{ reconciliation.conclusion }}</p>
      <div class="ho-chip-row">
        <span class="ho-chip" :class="reconciliation.captureConfirmed ? 'chip-ok' : 'chip-warn'">
          捕获确认：{{ reconciliation.capture ? reconciliation.capture.status : '未找到同号' }}
        </span>
        <span class="ho-chip" :class="reconciliation.sheet ? 'chip-ok' : 'chip-warn'">
          接班单：{{ reconciliation.sheet ? reconciliation.sheet.status : '无' }}
        </span>
        <span class="ho-chip" :class="reconciliation.completedReceipts.length ? 'chip-ok' : 'chip-warn'">
          已办成回执 {{ reconciliation.completedReceipts.length }} 份
        </span>
        <span v-if="reconciliation.pendingReceipts.length" class="ho-chip chip-pending">
          暂存待重试回执 {{ reconciliation.pendingReceipts.length }} 份
        </span>
        <span class="ho-chip" :class="reconciliation.inventoryPosted ? 'chip-ok' : 'chip-muted'">
          正式库存：{{ reconciliation.inventoryPosted ? '已入账' : reconciliation.inventoryReady ? '可入账' : '未满足' }}
        </span>
      </div>
    </div>

    <section v-if="showForm" class="ho-card ho-form-card" data-testid="application-form">
      <h3>提交待分办申请</h3>
      <p class="ho-hint">
        接班人填写原盘点号与原捕获号；处置方式留空时，申请以「待分办」进入批准环节，不会提前签收。
      </p>
      <div class="ho-form-grid">
        <label class="ho-field">
          <span>原盘点号 <em class="req">*</em></span>
          <input v-model="form.sheetNo" data-testid="apply-sheet-no" placeholder="如 PD-20261211-02" />
        </label>
        <label class="ho-field">
          <span>原捕获号（昆虫诱捕登记编号）</span>
          <input v-model="form.captureNo" data-testid="apply-capture-no" placeholder="如 INSE-0002，与昆虫页同号" />
        </label>
        <label class="ho-field">
          <span>接班人</span>
          <input v-model="form.applicant" data-testid="apply-applicant" />
        </label>
        <label class="ho-field">
          <span>箱号 / 批次说明</span>
          <input v-model="form.boxLabel" data-testid="apply-box-label" placeholder="如 北坡样线第 2 箱" />
        </label>
        <label class="ho-field">
          <span>原班名称</span>
          <input v-model="form.originalShift" data-testid="apply-original-shift" />
        </label>
        <label class="ho-field">
          <span>原班具名负责人</span>
          <input v-model="form.originalLeader" data-testid="apply-original-leader" placeholder="到场并确认实物退回的具名负责人" />
        </label>
        <label class="ho-field">
          <span>乙班名称（已现场实数）</span>
          <input v-model="form.secondShift" data-testid="apply-second-shift" />
        </label>
        <label class="ho-field">
          <span>乙班负责人</span>
          <input v-model="form.secondLeader" data-testid="apply-second-leader" />
        </label>
        <label class="ho-field">
          <span>处置意向（提交时可不选）</span>
          <select v-model="formChoice" data-testid="apply-disposition">
            <option value="">不选择（提交为待分办）</option>
            <option value="暂管">暂管意向（乙班凭同号暂管）</option>
            <option value="退回">退回意向（原班签收实物）</option>
          </select>
        </label>
        <label class="ho-field ho-field-wide">
          <span>申请备注</span>
          <input v-model="form.note" data-testid="apply-note" placeholder="如：原页面确认写入失败，导出同号后照原号办理" />
        </label>
      </div>
      <div class="page-actions ho-form-actions">
        <button class="btn primary" data-testid="submit-application" type="button" @click="submitApplication">
          提交待分办申请
        </button>
        <span class="ho-inline-feedback" :class="formFeedback.kind" data-testid="application-feedback">{{ formFeedback.message }}</span>
      </div>
    </section>

    <section class="ho-list" data-testid="sheet-list">
      <article
        v-for="sheet in sheets"
        :key="sheet.id"
        class="ho-card ho-sheet"
        :data-testid="`sheet-${sheet.refNo}`"
        :data-sheet-status="sheet.status"
        :data-sync="sheet.sync ?? 'saved'"
      >
        <div class="ho-card-head">
          <div class="ho-title-block">
            <h3>盘点接班单 {{ sheet.sheetNo }}</h3>
            <p class="ho-nos">
              原盘点号 <b data-testid="sheet-no-value">{{ sheet.sheetNo }}</b>
              ｜ 原捕获号 <b :data-testid="`capture-no-${sheet.refNo}`">{{ sheet.captureNo }}</b>
              ｜ 核对原号 <b>{{ sheet.refNo }}</b>
              <span v-if="sheet.boxLabel">｜ {{ sheet.boxLabel }}</span>
            </p>
            <p class="ho-capture-line" :data-testid="`capture-chip-${sheet.refNo}`">
              <template v-if="captureInfo(sheet)">
                昆虫诱捕同号捕获「{{ captureInfo(sheet)?.code }}」已保存确认状态：
                <b :class="captureInfo(sheet)?.status === '已确认' ? 'text-ok' : 'text-warn'">{{ captureInfo(sheet)?.status }}</b>
              </template>
              <template v-else>昆虫诱捕已保存记录中暂无同号捕获（以已保存数据为准）</template>
            </p>
          </div>
          <div class="ho-head-badges">
            <span class="ho-badge" :class="statusBadgeClass(sheet.status)" :data-testid="`sheet-status-${sheet.refNo}`">{{ sheet.status }}</span>
            <span v-if="sheet.sync === 'pending'" class="ho-badge badge-pending" :data-testid="`sheet-sync-${sheet.refNo}`">有未落盘操作</span>
          </div>
        </div>

        <dl class="ho-meta">
          <dt>接班人</dt>
          <dd :data-testid="`meta-applicant-${sheet.refNo}`">{{ sheet.applicant }}</dd>
          <dt>提交时间</dt>
          <dd>{{ displayTime(sheet.createdAt) }}</dd>
          <dt>原班</dt>
          <dd :data-testid="`meta-original-${sheet.refNo}`">
            {{ sheet.original.shiftName }}；具名负责人：<b>{{ sheet.original.leader || '（未登记具名）' }}</b>
          </dd>
          <dt>乙班</dt>
          <dd :data-testid="`meta-second-${sheet.refNo}`">
            {{ sheet.second.shiftName }}<template v-if="sheet.second.leader">；负责人：{{ sheet.second.leader }}</template>（已现场实数这一箱）
          </dd>
          <dt>处置选择</dt>
          <dd :data-testid="`meta-disposition-${sheet.refNo}`">{{ sheet.disposition || '未选择（提交为待分办）' }}</dd>
          <dt>当前持有</dt>
          <dd :data-testid="`holder-${sheet.refNo}`">{{ sheet.holder || '待分办 / 待签收' }}</dd>
        </dl>

        <div v-if="sheet.status === '待分办'" class="ho-panel ho-decide" :data-testid="`decision-panel-${sheet.refNo}`">
          <div class="ho-panel-title">分办批准（申请提交时未选暂管或退回）</div>
          <label class="ho-inline-label">
            批准人
            <input
              class="ho-small-input"
              :value="approverDraft[sheet.refNo] || '盘点值班负责人'"
              :data-testid="`approver-name-${sheet.refNo}`"
              @input="approverDraft[sheet.refNo] = ($event.target as HTMLInputElement).value"
            />
          </label>
          <div class="ho-actions">
            <button class="btn primary" :data-testid="`approve-custody-${sheet.refNo}`" type="button" @click="approve(sheet, '暂管')">
              实际批准乙班暂管
            </button>
            <button class="btn primary" :data-testid="`approve-return-${sheet.refNo}`" type="button" @click="approve(sheet, '退回')">
              批准退回（具名原班签收）
            </button>
          </div>
        </div>

        <div class="ho-panel ho-sign" :data-testid="`sign-panel-${sheet.refNo}`">
          <div class="ho-sign-row">
            <label v-if="sheet.status === '暂管待签收'" class="ho-inline-label">
              乙班签收人
              <input
                class="ho-small-input"
                :value="signerDraft[`暂管:${sheet.refNo}`] || sheet.second.leader || sheet.second.shiftName"
                :data-testid="`signer-custody-${sheet.refNo}`"
                @input="signerDraft[`暂管:${sheet.refNo}`] = ($event.target as HTMLInputElement).value"
              />
            </label>
            <label v-if="sheet.status === '退回待签收'" class="ho-inline-label">
              原班具名签收人
              <input
                class="ho-small-input"
                :value="signerDraft[`退回:${sheet.refNo}`] || sheet.original.leader || sheet.original.shiftName"
                :data-testid="`signer-return-${sheet.refNo}`"
                @input="signerDraft[`退回:${sheet.refNo}`] = ($event.target as HTMLInputElement).value"
              />
            </label>
          </div>
          <div class="ho-actions">
            <button
              v-if="sheet.status === '暂管待签收'"
              class="btn primary"
              :data-testid="`sign-custody-${sheet.refNo}`"
              type="button"
              @click="sign(sheet, '暂管')"
            >
              乙班在接班页面签收（暂管这箱）
            </button>
            <button
              v-else
              class="btn ho-locked"
              disabled
              :data-testid="`sign-custody-${sheet.refNo}`"
              :title="custodyLockReason(sheet)"
            >
              乙班领取暂管{{ sheet.status === '已暂管' ? '（已签收）' : '（不可办理）' }}
            </button>

            <button
              v-if="sheet.status === '退回待签收'"
              class="btn primary"
              :data-testid="`sign-return-${sheet.refNo}`"
              type="button"
              @click="sign(sheet, '退回')"
            >
              具名原班从原号签收实物退回
            </button>
            <button
              v-else
              class="btn ho-locked"
              disabled
              :data-testid="`sign-return-${sheet.refNo}`"
              :title="returnLockReason(sheet)"
            >
              原班签出退回{{ sheet.status === '已退回' ? '（已签收）' : '（不可办理）' }}
            </button>
          </div>
          <p class="ho-lock-hint" :data-testid="`mutex-hint-${sheet.refNo}`">{{ mutexHint(sheet) }}</p>
        </div>

        <section class="ho-receipts" :data-testid="`receipts-${sheet.refNo}`">
          <h4>实物回执核对（按原捕获号 / 原盘点号）</h4>
          <div
            v-for="receipt in sheet.receipts"
            :key="receipt.id"
            class="ho-receipt"
            :data-testid="`receipt-${receipt.id}`"
            :data-persisted="String(receipt.persisted)"
          >
            <span class="ho-badge" :class="receipt.persisted ? 'badge-ok' : 'badge-pending'" :data-testid="`receipt-state-${receipt.id}`">
              {{ receipt.persisted ? '已办成·已持久化' : '保存失败·暂存待重试' }}
            </span>
            <b>{{ receipt.kind }}</b>
            <span>原号 {{ receipt.refNo }}</span>
            <span>{{ receipt.actorRole === 'second' ? '乙班' : '原班' }}签收人：{{ receipt.actorName }}</span>
            <span>{{ displayTime(receipt.createdAt) }}</span>
            <span class="ho-receipt-id">回执号 {{ receipt.id }}</span>
          </div>
          <p v-if="!sheet.receipts.length" class="ho-muted" data-testid="receipts-empty">暂无实物回执；签收办理后在这里按原号核对。</p>
        </section>

        <section class="ho-vouchers" :data-testid="`vouchers-${sheet.refNo}`">
          <h4>入账凭证</h4>
          <div
            v-for="voucher in sheet.vouchers"
            :key="voucher.id"
            class="ho-voucher"
            :data-testid="`voucher-${voucher.no}`"
          >
            <span class="ho-badge badge-ok">已生成·已持久化</span>
            {{ voucher.kind }}：凭证号 <b>{{ voucher.no }}</b>（关联回执 {{ voucher.receiptId }}）
          </div>
          <p v-if="sheet.receipts.some((r) => !r.persisted)" class="ho-warn-text" :data-testid="`voucher-blocked-${sheet.refNo}`">
            签收结果尚未保存成功：失败时的登记和签收不生成入账凭证；存储恢复后点「重试保存」，回执办成时凭证才会生成。
          </p>
          <p v-else-if="!sheet.vouchers.length" class="ho-muted" :data-testid="`vouchers-empty-${sheet.refNo}`">
            尚未完成签收，暂无入账凭证；失败时的登记和签收不会生成凭证。
          </p>
        </section>

        <section class="ho-inventory" :data-testid="`inventory-${sheet.refNo}`">
          <h4>正式库存入账（须核对昆虫捕获确认已保存成功）</h4>
          <p v-if="sheet.inventoryPosting" class="ho-ok-text" :data-testid="`inventory-done-${sheet.refNo}`">
            已入正式库存：入账号 {{ sheet.inventoryPosting.no }}，原捕获号 {{ sheet.inventoryPosting.captureNo }}，
            依据凭证 {{ sheet.inventoryPosting.voucherNo }}。未保存成功的捕获不会进入正式库存。
          </p>
          <template v-else>
            <p class="ho-muted" :data-testid="`inventory-gate-${sheet.refNo}`">{{ inventoryGateText(sheet) }}</p>
            <button
              class="btn"
              :data-testid="`post-inventory-${sheet.refNo}`"
              type="button"
              :disabled="!inventoryReady(sheet)"
              @click="postInventory(sheet)"
            >
              办理正式库存入账
            </button>
          </template>
        </section>
      </article>

      <div v-if="!sheets.length" class="ho-empty" data-testid="sheet-empty">
        暂无盘点接班单。请在上方提交原盘点号的待分办申请，或在「昆虫诱捕」列表某行点「盘点接班」按原捕获号带入。
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute } from 'vue-router'

import { handoverService } from '@/api/handover-service'
import { listRows } from '@/data/local-store'
import type { ActionResult } from '@/data/types'
import {
  displayTime,
  matchCapture,
  type ApplicationInput,
  type HandoverSheet,
  type Reconciliation,
  type SignMode,
} from '@/domain/handover'

const route = useRoute()
const service = handoverService

const tick = ref(0)
const sheets = computed<HandoverSheet[]>(() => {
  // 依赖 tick：服务在操作/外部同步后通知刷新投影
  void tick.value
  return service.getViewSheets()
})
const pendingCount = computed(() => {
  void tick.value
  return service.getPendingCount()
})
const healthText = computed(() => {
  void tick.value
  return service.getHealthText()
})

const showForm = ref(true)
const form = reactive<ApplicationInput>({
  sheetNo: '',
  captureNo: '',
  applicant: '接班人',
  note: '',
  boxLabel: '',
  originalShift: '原班',
  originalLeader: '',
  secondShift: '乙班',
  secondLeader: '',
})
const formChoice = ref<'' | SignMode>('')
const formFeedback = reactive<{ message: string; kind: 'error' | 'success' | 'pending' }>({ message: '', kind: 'error' })
const notice = reactive<{ message: string; kind: 'error' | 'success' | 'pending' | 'info' }>({ message: '', kind: 'info' })
const approverDraft = reactive<Record<string, string>>({})
const signerDraft = reactive<Record<string, string>>({})
const query = ref('')
const reconciliation = ref<Reconciliation | null>(null)

let unsubscribe: (() => void) | null = null

function setNotice(result: ActionResult): void {
  notice.message = result.message
  notice.kind = result.ok ? 'success' : result.pending ? 'pending' : 'error'
  tick.value += 1
}

function submitApplication(): void {
  const result = service.submitApplication({ ...form })
  formFeedback.message = result.message
  formFeedback.kind = result.ok ? 'success' : result.pending ? 'pending' : 'error'
  notice.message = result.message
  notice.kind = result.ok ? 'success' : result.pending ? 'pending' : 'error'
  if (result.ok) {
    form.sheetNo = ''
    form.captureNo = ''
    form.note = ''
    formChoice.value = ''
  }
  tick.value += 1
}

function approve(sheet: HandoverSheet, mode: SignMode): void {
  const approver = approverDraft[sheet.refNo] || '盘点值班负责人'
  setNotice(service.approve(sheet.refNo, mode, approver))
}

function sign(sheet: HandoverSheet, mode: SignMode): void {
  const key = `${mode}:${sheet.refNo}`
  const fallback = mode === '暂管' ? sheet.second.leader || sheet.second.shiftName : sheet.original.leader || sheet.original.shiftName
  const actorName = signerDraft[key]?.trim() || fallback
  setNotice(service.sign(sheet.refNo, mode, actorName))
}

function postInventory(sheet: HandoverSheet): void {
  setNotice(service.postInventory(sheet.refNo))
}

function flushPending(): void {
  setNotice(service.flushPending())
}

function checkStorage(): void {
  service.reload()
  const writable = typeof window !== 'undefined' && (() => {
    try {
      window.localStorage.setItem('eco-monitor:write-probe', '1')
      window.localStorage.removeItem('eco-monitor:write-probe')
      return true
    } catch {
      return false
    }
  })()
  notice.message = writable
    ? '本机存储可写入；如已有暂存操作，请点「重试保存」。'
    : '本机存储仍被浏览器拒绝写入，实物回执继续在本页核对，恢复后再重试。'
  notice.kind = writable ? 'success' : 'error'
  tick.value += 1
}

function runReconcile(): void {
  if (!query.value.trim()) {
    reconciliation.value = null
    return
  }
  reconciliation.value = service.reconcile(query.value)
}

function clearReconcile(): void {
  query.value = ''
  reconciliation.value = null
}

function captureInfo(sheet: HandoverSheet) {
  return matchCapture(listRows('insect'), sheet.captureNo)
}

function inventoryReady(sheet: HandoverSheet): boolean {
  const capture = captureInfo(sheet)
  const receiptsOk = sheet.receipts.length > 0 && sheet.receipts.every((r) => r.persisted)
  const done = sheet.status === '已暂管' || sheet.status === '已退回'
  return done && receiptsOk && capture?.status === '已确认'
}

function inventoryGateText(sheet: HandoverSheet): string {
  const capture = captureInfo(sheet)
  if (sheet.status !== '已暂管' && sheet.status !== '已退回') return '接班单尚未完成签收，不能办理正式库存入账。'
  if (!sheet.receipts.every((r) => r.persisted)) return '存在尚未保存成功的签收回执：失败时的签收不能生成凭证，也不能入正式库存；请先重试保存。'
  if (!capture) return `昆虫诱捕已保存记录中找不到原捕获号 ${sheet.captureNo}，不能入账。`
  if (capture.status !== '已确认') return `原捕获号 ${capture.code} 的确认结果当前为「${capture.status}」，尚未保存成功的确认不得入正式库存；请回到昆虫诱捕工作台用「确认记录」办理并在写入恢复后重试。`
  return '签收回执与捕获确认均已持久化，可以办理正式库存入账。'
}

function mutexHint(sheet: HandoverSheet): string {
  switch (sheet.status) {
    case '待分办':
      return '申请尚在待分办：批准前乙班与原班都不能提前签收。'
    case '暂管待签收':
      return '已批准乙班暂管：仅乙班可在接班页面签收；原班不能签出退回。'
    case '退回待签收':
      return '已批准退回：仅具名原班可从原号签收实物；乙班当班不能再领暂管。'
    case '已暂管':
      return '乙班已签收暂管并凭同号持有实物；原班不能再签出退回。'
    case '已退回':
      return '具名原班已从原号签收退回并收回实物；乙班当班不能再领暂管。'
    default:
      return ''
  }
}

function custodyLockReason(sheet: HandoverSheet): string {
  if (sheet.status === '已暂管') return '乙班已完成暂管签收'
  if (sheet.status === '退回待签收' || sheet.status === '已退回') return '已批准退回，乙班当班不能再领暂管'
  return '尚未批准乙班暂管，不能提前签收'
}

function returnLockReason(sheet: HandoverSheet): string {
  if (sheet.status === '已退回') return '具名原班已完成退回签收'
  if (sheet.status === '暂管待签收' || sheet.status === '已暂管') return '已批准乙班暂管，原班不能签出退回'
  return '尚未批准退回，具名原班不能提前签收'
}

function statusBadgeClass(status: string): string {
  if (status === '已暂管' || status === '已退回') return 'badge-ok'
  if (status === '待分办') return 'badge-muted'
  return 'badge-warn'
}

function downloadText(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

function exportHandover(): void {
  const { filename, content } = service.exportCsv()
  downloadText(filename, content)
  notice.message = `已导出 ${filename}，含各单回执持久化状态，可按原号核对。`
  notice.kind = 'success'
  tick.value += 1
}

const DEMO_INPUT: ApplicationInput = {
  sheetNo: 'PD-20261211-02',
  captureNo: 'INSE-0002',
  applicant: '接班人',
  note: '两班在等确认；原页面确认写入失败后导出同号，乙班已实数这一箱',
  boxLabel: '北坡样线第 2 箱',
  originalShift: '原班',
  originalLeader: '周明远',
  secondShift: '乙班',
  secondLeader: '陈乙',
}

function loadDemo(): void {
  const result = service.submitApplication({ ...DEMO_INPUT })
  formFeedback.message = result.message
  formFeedback.kind = result.ok ? 'success' : result.pending ? 'pending' : 'error'
  notice.message = result.message
  notice.kind = result.ok ? 'success' : result.pending ? 'pending' : 'error'
  query.value = DEMO_INPUT.captureNo
  reconciliation.value = service.reconcile(DEMO_INPUT.captureNo)
  tick.value += 1
}

onMounted(() => {
  unsubscribe = service.subscribe(() => {
    tick.value += 1
  })
  const capture = String(route.query.capture ?? '').trim()
  const no = String(route.query.no ?? '').trim()
  if (capture) {
    form.captureNo = capture
    query.value = capture
    reconciliation.value = service.reconcile(capture)
  } else if (no) {
    form.sheetNo = no
    query.value = no
    reconciliation.value = service.reconcile(no)
  }
})

onBeforeUnmount(() => {
  unsubscribe?.()
})
</script>

<style scoped>
.handover-page {
  padding-bottom: 48px;
}
.ho-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
  padding: 10px 14px;
  margin: 12px 0;
  font-size: 13px;
}
.ho-banner[data-state='denied'] {
  border-color: #e6a23c;
  background: #fff7e8;
  color: #8a4b00;
}
.ho-banner[data-state='ok'] {
  border-color: #b7dcc4;
  background: #f0f8f3;
  color: #17663b;
}
.ho-banner-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}
.ho-banner-text {
  flex: 1;
  line-height: 1.6;
}
.ho-flush {
  flex: none;
  min-height: 36px;
  padding: 4px 14px;
}
.ho-notice {
  border-radius: 8px;
  padding: 10px 14px;
  font-size: 13px;
  line-height: 1.7;
  margin-bottom: 12px;
  border: 1px solid transparent;
}
.notice-success {
  background: #ecf7f0;
  border-color: #b7dcc4;
  color: #17663b;
}
.notice-error {
  background: #fdecea;
  border-color: #f3b6b0;
  color: #b42318;
}
.notice-pending {
  background: #fff7e8;
  border-color: #e6a23c;
  color: #8a4b00;
}
.notice-info {
  background: #eef4fb;
  border-color: #bcd3f0;
  color: #1f4e79;
}
.ho-reconcile {
  display: flex;
  gap: 10px;
  align-items: flex-end;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.ho-reconcile-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
  flex: 1;
  min-width: 260px;
}
.ho-reconcile-label input {
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 8px 10px;
  font: inherit;
}
.ho-reconcile-result {
  background: #fff;
  border: 1px solid var(--border);
  border-left: 4px solid var(--brand);
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 16px;
}
.ho-conclusion {
  margin: 0 0 8px;
  font-size: 13px;
  line-height: 1.8;
}
.ho-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.ho-chip {
  font-size: 12px;
  border-radius: 999px;
  padding: 3px 10px;
  background: #eef2f7;
  color: #334155;
}
.chip-ok { background: #e3f4ea; color: #17663b; }
.chip-warn { background: #fdecea; color: #b42318; }
.chip-pending { background: #fff3df; color: #8a4b00; }
.chip-muted { background: #eef2f7; color: #64748b; }
.ho-card {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 18px 20px;
  margin-bottom: 16px;
  box-shadow: 0 1px 2px rgb(16 24 40 / 4%);
}
.ho-form-card h3,
.ho-sheet h3 {
  margin: 0;
  font-size: 18px;
}
.ho-hint {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
  margin: 6px 0 14px;
}
.ho-form-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
}
.ho-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--muted);
}
.ho-field-wide {
  grid-column: 1 / -1;
}
.ho-field input,
.ho-field select {
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 9px 10px;
  font: inherit;
  color: #192e27;
  background: #fff;
}
.req { color: #b42318; font-style: normal; }
.ho-form-actions {
  margin-top: 14px;
  align-items: center;
}
.ho-inline-feedback {
  font-size: 13px;
  line-height: 1.6;
}
.ho-inline-feedback.error { color: #b42318; }
.ho-inline-feedback.success { color: #17663b; }
.ho-inline-feedback.pending { color: #8a4b00; }
.ho-card-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: flex-start;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--border);
  padding-bottom: 12px;
  margin-bottom: 12px;
}
.ho-nos {
  margin: 6px 0 4px;
  font-size: 13px;
  color: #334155;
  line-height: 1.7;
}
.ho-capture-line {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
}
.text-ok { color: #17663b; }
.text-warn { color: #b42318; }
.ho-head-badges {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.ho-badge {
  display: inline-block;
  font-size: 12px;
  border-radius: 999px;
  padding: 3px 12px;
  white-space: nowrap;
  background: #eef2f7;
  color: #334155;
  border: 1px solid transparent;
}
.badge-ok { background: #e3f4ea; color: #17663b; border-color: #b7dcc4; }
.badge-warn { background: #fff3df; color: #8a4b00; border-color: #eccb92; }
.badge-pending { background: #fdecea; color: #b42318; border-color: #f3b6b0; }
.badge-muted { background: #eef2f7; color: #475569; border-color: var(--border); }
.ho-meta {
  display: grid;
  grid-template-columns: 130px 1fr 130px 1fr;
  gap: 6px 12px;
  margin: 0 0 14px;
  font-size: 13px;
}
.ho-meta dt {
  color: var(--muted);
}
.ho-meta dd {
  margin: 0;
  line-height: 1.6;
}
.ho-panel {
  border: 1px dashed var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  margin-bottom: 12px;
  background: #fafcfb;
}
.ho-decide {
  border-color: #b9c9bd;
  background: #f6faf7;
}
.ho-panel-title {
  font-size: 13px;
  font-weight: 700;
  color: #344e40;
  margin-bottom: 10px;
}
.ho-inline-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #334155;
  margin-bottom: 10px;
  flex-wrap: wrap;
}
.ho-small-input {
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 6px 9px;
  font: inherit;
  min-width: 180px;
}
.ho-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.ho-sign-row {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
.ho-locked {
  opacity: 0.62;
  cursor: not-allowed;
}
.ho-lock-hint {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.7;
}
.ho-receipts h4,
.ho-vouchers h4,
.ho-inventory h4 {
  margin: 14px 0 8px;
  font-size: 14px;
  color: #344e40;
}
.ho-receipt,
.ho-voucher {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 12px;
  margin-bottom: 8px;
  font-size: 13px;
  line-height: 1.6;
  background: #fff;
}
.ho-receipt-id {
  color: var(--muted);
  font-size: 12px;
}
.ho-muted {
  color: var(--muted);
  font-size: 13px;
  margin: 6px 0;
}
.ho-warn-text {
  color: #b42318;
  font-size: 13px;
  line-height: 1.7;
  margin: 6px 0;
}
.ho-ok-text {
  color: #17663b;
  font-size: 13px;
  line-height: 1.7;
  margin: 6px 0 10px;
}
.ho-empty {
  border: 1px dashed var(--border);
  border-radius: 12px;
  padding: 36px 20px;
  text-align: center;
  color: var(--muted);
  font-size: 14px;
  background: #fff;
}
@media (max-width: 900px) {
  .ho-form-grid { grid-template-columns: 1fr; }
  .ho-meta { grid-template-columns: 110px 1fr; }
}
</style>

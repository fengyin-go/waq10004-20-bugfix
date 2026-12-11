import { reactive } from 'vue'

export type FeedbackKind = 'error' | 'success' | 'info'

// 工作台列表下方的操作提示。独立于表格组件，
// 写入失败时只刷新提示条，不触发 3000 行表格重渲染（保证点击到下一个定时任务的间隔）。
export const feedback = reactive<{ message: string; kind: FeedbackKind; nonce: number }>({
  message: '',
  kind: 'error',
  nonce: 0,
})

export function setFeedback(message: string, kind: FeedbackKind = 'error'): void {
  feedback.message = message
  feedback.kind = kind
  feedback.nonce += 1
}

export function clearFeedback(): void {
  feedback.message = ''
}

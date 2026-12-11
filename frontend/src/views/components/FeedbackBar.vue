<template>
  <span
    v-if="feedback.message"
    class="feedback-text"
    :class="[`feedback-${feedback.kind}`, { 'error-text': feedback.kind === 'error' }]"
    role="status"
    aria-live="polite"
    data-testid="action-feedback"
    :data-kind="feedback.kind"
    :key="feedback.nonce"
  >
    {{ feedback.message }}
  </span>
</template>

<script setup lang="ts">
import { feedback } from '@/api/feedback'
</script>

<style scoped>
.feedback-text {
  font-size: 12px;
  line-height: 1.6;
  max-width: 70%;
  text-align: right;
  white-space: normal;
}
.feedback-error {
  color: #b42318;
  font-weight: 600;
}
.feedback-success {
  color: #17663b;
}
.feedback-info {
  color: #1f4e79;
}
</style>

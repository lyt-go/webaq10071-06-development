<template>
  <section class="page" data-testid="attribution-page">
    <header class="page-head">
      <div>
        <h2>浏览器资源时序 · 长任务归因复核</h2>
        <p class="page-desc">
          沿真实浏览器时序复核交互就绪查询的请求等待：把资源时序与长任务的重叠归因到具体区间；
          事件处理对照各组内允许值判定超标；同一段等待被两个操作引用时，阻塞凭据唯一结算；
          各次操作与整页结果都呈现实际关系，整页同一重叠区间只算一次。
        </p>
      </div>
      <div class="page-actions">
        <RouterLink class="btn" data-testid="back-to-tti" to="/tti">返回交互就绪</RouterLink>
        <RouterLink class="btn" data-testid="goto-event" to="/event">前往事件处理</RouterLink>
      </div>
    </header>

    <AttributionPanel />
  </section>
</template>

<script setup lang="ts">
import AttributionPanel from '@/components/AttributionPanel.vue'
</script>

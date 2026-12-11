<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">生态监测台</h1>
      <nav class="nav-list">
        <RouterLink v-for="item in navItems" :key="item.path" :to="item.path" class="nav-item">
          {{ item.label }}
        </RouterLink>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">生态监测站记录野外样方数据，沿样线核对比对植被覆盖与物种分布。</span>
      </header>
      <RouterView :key="$route.path" />
    </main>
  </div>
</template>

<script setup lang="ts">
const navItems = [{ label: "运营概览", path: "/" }, { label: "监测样地", path: "/plot" }, { label: "植被样方", path: "/quadrat" }, { label: "土壤剖面", path: "/soil" }, { label: "水样记录", path: "/watersample" }, { label: "空气质量", path: "/airquality" }, { label: "动物观测", path: "/wildlife" }, { label: "物候记录", path: "/phenology" }, { label: "冠层覆盖", path: "/canopy" }, { label: "凋落物", path: "/litter" }, { label: "根系采样", path: "/root" }, { label: "昆虫诱捕", path: "/insect" }, { label: "盘点接班单", path: "/handover" }, { label: "鸟类调查", path: "/bird" }, { label: "两栖调查", path: "/amphibian" }, { label: "栖息地评估", path: "/habitat" }, { label: "干扰记录", path: "/disturbance" }, { label: "恢复样地", path: "/restoration" }, { label: "碳储量", path: "/carbon" }, { label: "年度汇总", path: "/summary" }]
</script>

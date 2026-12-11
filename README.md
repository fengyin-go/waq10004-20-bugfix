# 生态监测台

生态监测站记录野外样方数据，沿样线核对比对植被覆盖与物种分布。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 监测样地 | `plot` | 监测样地 | 样地编号、样地类型、所在区域 |
| 植被样方 | `quadrat` | 植被样方 | 样方编号、植被类型、盖度 |
| 土壤剖面 | `soil` | 土壤剖面 | 剖面编号、土层深度、土壤类型 |
| 水样记录 | `watersample` | 水样记录 | 采样点编号、pH值、溶解氧 |
| 空气质量 | `airquality` | 空气质量 | 监测站点、污染物、浓度值 |
| 动物观测 | `wildlife` | 动物观测 | 物种名称、个体数量、活动类型 |
| 物候记录 | `phenology` | 物候记录 | 物种名称、物候阶段、记录日期 |
| 冠层覆盖 | `canopy` | 冠层覆盖 | 观测点编号、覆盖类型、郁闭度 |
| 凋落物 | `litter` | 凋落物 | 收集器编号、干重、收集日期 |
| 根系采样 | `root` | 根系采样 | 采样深度、根生物量、采样日期 |
| 昆虫诱捕 | `insect` | 昆虫诱捕 | 诱捕器编号、诱捕方式、捕获数量 |
| 鸟类调查 | `bird` | 鸟类调查 | 调查样线、鸟种名称、遇见数量 |
| 两栖调查 | `amphibian` | 两栖调查 | 调查水体、物种名称、数量统计 |
| 栖息地评估 | `habitat` | 栖息地评估 | 评估区域、栖息地类型、质量等级 |
| 干扰记录 | `disturbance` | 干扰记录 | 干扰类型、影响面积、发生日期 |
| 恢复样地 | `restoration` | 恢复样地 | 恢复措施、实施年份、覆盖面积 |
| 碳储量 | `carbon` | 碳储量 | 碳库类型、碳密度、估算方法 |
| 年度汇总 | `summary` | 年度汇总 | 汇总年份、监测指标、汇总人员 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `eco-monitor:entries` 这一项，或调用 `resetModule(模块)`。

## 本地写入失败的一致性约定

`src/data/local-store.ts` 采用「先序列化、`setItem` 成功后才提交内存缓存」：
浏览器拒绝写入（配额、隐私模式、安全策略）时抛出 `StorageWriteError`，内存缓存与
`localStorage` 都停留在上一次已保存状态。因此工作台列表、CSV 下载、重新打开三个入口
只会看到已持久化的状态；昆虫诱捕的「确认记录」失败时，列表下方提示「确认失败」，
该行仍为「待确认」，导出 CSV 与重开页面同样为「待确认」，存储恢复后再次点击即可，
状态流转本身幂等。3000 行规模下，单行动作只做单行精确替换并配合 `v-memo`，
点击到浏览器下一个定时任务的间隔保持在 95 ms 预算内（1280×800、生产构建、系统 Chromium 实测）。

## 盘点接班单（`/handover`）

昆虫诱捕等捕获按「原捕获号 / 原盘点号」进入盘点接班流程，代码在
`src/domain/handover.ts`（纯状态机）、`src/data/handover-store.ts`（独立键
`eco-monitor:handover:v1`）、`src/api/handover-service.ts` 与
`src/views/HandoverView.vue`，左侧导航「盘点接班单」进入（别名 `/shift-handover`、
`/inventory-handover`）。

- 接班人提交原盘点号的「待分办」申请，处置方式留空即不预选暂管/退回。
- 批准「乙班暂管」后只能由乙班在接班页面签收暂管回执，原班的退回签出按钮禁用；
  批准「退回」后只能由单据上的具名原班负责人从原号签收实物退回，乙班不能再领暂管。
- 签收成功且整单落盘后才生成实物回执与入账凭证（编号按原号+去向确定性生成，重放幂等，
  同一原号至多办成一次）。
- 写入被拒绝期间，操作进入会话待办：实物回执仍可在页面按原号核对并标记
  「保存失败·暂存待重试」，但不生成入账凭证；横幅「重试保存」在存储恢复后整批幂等补写。
- 正式库存入账额外校验同号昆虫捕获在已保存数据中为「已确认」；未保存成功的捕获
  不得入正式库存。页面提供「按原号核对」面板，重开页面后可核对谁持有、哪份回执/凭证已办成。
- 接班单可通过「导出接班单与回执」下载 CSV；昆虫页的「导出昆虫诱捕清单」仍只反映已保存状态。

验收自测脚本位于仓外 `/tmp/qa`（Playwright + 系统 Chromium），单元/领域测试在
`frontend/tests/`（`npm test`，含写入拒绝与两班互斥链路）。

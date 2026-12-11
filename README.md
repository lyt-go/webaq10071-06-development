# 加载时序图

登记页面加载时序剖面，记录首次加载至交互就绪的完整资源序列。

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
| 加载序列 | `timeline` | 加载序列 | 页面路径、起始时刻、就绪时刻 |
| DNS解析 | `dns` | DNS解析 | 解析域名、解析耗时、返回地址 |
| TCP连接 | `tcp` | TCP连接 | 目标地址、握手耗时、复用标记 |
| TLS握手 | `ssl` | TLS握手 | 证书域名、协议版本、握手耗时 |
| 首字节时间 | `ttfb` | 首字节时间 | 请求URL、TTFB毫秒、服务响应 |
| 首次绘制 | `fcp` | 首次绘制 | 绘制元素、绘制时刻、屏幕占比 |
| 最大绘制 | `lcp` | 最大绘制 | 元素标签、呈现时刻、加载来源 |
| 首次输入 | `fid` | 首次输入 | 事件类型、输入延迟、处理耗时 |
| 交互就绪 | `tti` | 交互就绪 | 就绪时刻、长任务数、阻塞因素 |
| 慢资源 | `slow` | 慢资源 | 资源路径、加载耗时、阻塞影响 |
| 加载优先级 | `priority` | 加载优先级 | 资源路径、请求优先级、获取次序 |
| 阻塞清单 | `block` | 阻塞清单 | 阻塞资源、阻塞类型、阻塞时长 |
| 渲染阶段 | `render` | 渲染阶段 | 阶段名称、开始时刻、结束时刻 |
| 内存回收 | `gc` | 内存回收 | 回收类型、回收时刻、释放体积 |
| 事件处理 | `event` | 事件处理 | 事件类型、捕获时间、处理耗时 |
| 聚合分析 | `summary` | 聚合分析 | 页面路径、采样次数、中位耗时 |
| 阈值监控 | `threshold` | 阈值监控 | 指标名称、预设阈值、达标判定 |
| 导出报告 | `export` | 导出报告 | 报告格式、覆盖日期、生成时刻 |

## 长任务归因复核（新增专项页）

路由 `/attribution`（侧边栏「长任务归因」；在 `交互就绪`、`事件处理` 模块页底部内嵌同一面板；
别名 `/long-task-attribution`、`/timing-attribution`、`/tti-attribution`、`/longtask` 也可直达）。

它把「交互就绪」查询的一次资源等待沿真实浏览器时序拆到可核对的重叠依据，解决同一阻塞证据被两个操作重复领用的问题：

- **基线时序**（`src/domain/attribution/scenario.ts`）：资源等待 `RW-TTI-QUERY-001` 为 [1200,3000]ms（全长 1800ms），
  其中真实发生两段长任务 `LT-0001`（[1320,1600]，280ms）与 `LT-0002`（[1900,2480]，580ms），
  形成重叠依据 `OV-0001`=280ms、`OV-0002`=580ms；去重主线程占用 **860ms**，无重叠的网络切片合计 **940ms**（860+940=1800 闭合）。
- **原请求归因**：切片表逐段标明 `网络等待`（NET-0001/0002/0003）与 `主线程占用`（OV-0001/0002），并附 Resource Timing 网络阶段。
- **两次操作复核**：`OP-TTI-QUERY-01`（发起请求的原操作，交互就绪复核组允许值 600ms）与
  `OP-RELEASE-EVENT-02`（后来实际受到主线程等待影响的操作，发布事件复核组允许值 300ms）引用同一个等待；
  事件处理复核按去重重叠 860ms 判定两者都**超过组内允许值**。两次独立发布检查 `REL-TTI-ACCEPT-01`、`REL-RELEASE-ACCEPT-02` 同时申请凭据。
- **唯一结算**：阻塞凭据 `CB-RW-TTI-QUERY-001` 只有一份。面板可一键把归属结算给任一采用路径（默认第一种：发起请求的原操作；可改判、可清除），
  归属方在发布时可领取完整 860ms 阻塞；另一方仍可核对全部真实等待，但发布状态为「仅核对证据，不重复领取」。
  结算状态持久化在 `localStorage` 的 `load-timeline:attribution-state:v1`。
- **整页去重**：`src/domain/attribution/engine.ts` 用区间交集/并集/补集计算；整页合计按重叠区间物理身份只计一次
  （去重 860ms，而不是两操作申领口径 1720ms），并展示重复领取拦截次数。
- **真实采集与性能口径**：`src/perf/timing-collector.ts` 用 `PerformanceObserver` 异步采集 `longtask`/`resource`，
  回调只做定长记录；面板提供「连续复测 100 次按钮操作」与 `data-testid="retest-probe"` 探针按钮。
  生产构建（`npm run build` + `vite preview`）下，连续 100 次按钮操作窗口内长任务数为 0（已用独立 PerformanceObserver 复测验证）。
- **编程接口**：浏览器控制台或自动化脚本可调用 `window.__TIMING_ATTRIBUTION__`
  （别名 `window.__LONG_TASK_ATTRIBUTION__`、`window.__ATTRIBUTION_API__`），
  提供 `getPageAggregation()`、`report()`、`getClaim(id)`、`settle(id)`、`review(id)`、`reset()` 与 `collector`。
- 主要自动化钩子：`data-testid="attribution-panel"`、`timeline-bar-LT-0001/LT-0002/OV-0001/OV-0002`、
  `slice-OV-0001`、`operation-card-OP-TTI-QUERY-01`、`operation-card-OP-RELEASE-EVENT-02`、
  `verdict-*`、`claim-*`、`settle-to-*`、`settlement-banner`、`page-dedup-block-ms`、`page-raw-claim`、
  `retest-100-run`、`retest-probe`、`retest-longtask-count`。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `load-timeline:entries` 这一项，或调用 `resetModule(模块)`。

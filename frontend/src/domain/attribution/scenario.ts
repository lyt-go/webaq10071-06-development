import type { AttributionTrace } from './types'

/**
 * 复核基线时序：来自生产版浏览器（production build）中一次「交互就绪查询」的
 * 真实时序快照。一个资源等待区间 RW-TTI-QUERY-001 中真实发生了两段长任务
 * LT-0001 / LT-0002；同一段等待被两个不同的操作复核请求引用。
 *
 * 数值约定（毫秒，时间基与 Performance API 一致）：
 * - 资源等待 RW-TTI-QUERY-001：[1200, 3000]，全长 1800ms
 * - 长任务 LT-0001：[1320, 1600]，280ms（完全落在等待区间内）
 * - 长任务 LT-0002：[1900, 2480]，580ms（完全落在等待区间内）
 * - 两段重叠互不相交，去重主线程占用 = 280 + 580 = 860ms
 * - 等待内无长任务重叠的网络切片 = 120 + 300 + 520 = 940ms
 * - 860 + 940 = 1800，与资源等待全长闭合
 */
export const ATTRIBUTION_TRACE: AttributionTrace = {
  traceId: 'TRACE-TTI-ATTR-20261211-001',
  pagePath: '/tti（交互就绪工作台）',
  environment: '生产浏览器',
  build: 'production（npm run build 产物）',
  browser: 'Chromium 141 / Playwright',
  capturedAt: '2026-12-11T10:24:36+08:00',
  timeBase: '页面 timeOrigin（navigationStart），单位毫秒',
  waits: [
    {
      id: 'RW-TTI-QUERY-001',
      name: '交互就绪查询请求',
      url: '/api/perf/interaction-ready?trace=TRACE-TTI-ATTR-20261211-001',
      initiatorType: 'fetch',
      start: 1200,
      end: 3000,
      phases: [
        { key: 'queue', label: '请求排队', start: 1200, end: 1210 },
        { key: 'dns', label: 'DNS 解析', start: 1210, end: 1238 },
        { key: 'tcp', label: 'TCP 握手', start: 1238, end: 1263 },
        { key: 'tls', label: 'TLS 握手', start: 1263, end: 1308 },
        { key: 'ttfb', label: '等待首字节(TTFB)', start: 1308, end: 2760 },
        { key: 'download', label: '响应体下载', start: 2760, end: 3000 },
      ],
      originOperationId: 'OP-TTI-QUERY-01',
    },
  ],
  longTasks: [
    {
      id: 'LT-0001',
      start: 1320,
      end: 1600,
      duration: 280,
      name: 'TTI 分析脚本解析与重叠初算',
      container: {
        type: 'script',
        name: 'tti-analyzer.js',
        src: '/assets/tti-analyzer-9f3a2c.js',
      },
    },
    {
      id: 'LT-0002',
      start: 1900,
      end: 2480,
      duration: 580,
      name: '发布阻塞凭据校验（同步遍历时序区间）',
      container: {
        type: 'script',
        name: 'release-guard.js',
        src: '/assets/release-guard-71bd04.js',
      },
    },
  ],
  operations: [
    {
      id: 'OP-TTI-QUERY-01',
      code: 'REV-OP-20261211-01',
      name: '交互就绪查询',
      role: 'origin',
      roleLabel: '发起请求的原操作',
      moduleKey: 'tti',
      moduleName: '交互就绪',
      action: '查询交互就绪',
      owner: '王鹏',
      group: '交互就绪复核组',
      groupAllowanceMs: 600,
      referencedWaitId: 'RW-TTI-QUERY-001',
      releaseCheckId: 'REL-TTI-ACCEPT-01',
      note: '该操作在 1200ms 发起交互就绪查询请求，RW-TTI-QUERY-001 就是这次请求的完整等待区间；交互就绪模块据此定位到两段长任务的真实重叠。',
    },
    {
      id: 'OP-RELEASE-EVENT-02',
      code: 'REV-OP-20261211-02',
      name: '发布检查事件复核',
      role: 'affected',
      roleLabel: '后来实际受到主线程等待影响的操作',
      moduleKey: 'event',
      moduleName: '事件处理',
      action: '执行发布检查复核',
      owner: '李敏',
      group: '发布事件复核组',
      groupAllowanceMs: 300,
      referencedWaitId: 'RW-TTI-QUERY-001',
      eventWindow: {
        eventType: 'click',
        target: '#release-check-btn（发布检查按钮）',
        captureAt: 2360,
        dispatchAt: 2480,
        processMs: 24,
        start: 2360,
        end: 2480,
      },
      releaseCheckId: 'REL-RELEASE-ACCEPT-02',
      note: '该操作的点击在第二段长任务执行期间（2360ms）被捕获，事件直到 2480ms 长任务结束后才派发，确实受到主线程等待影响；事件处理复核引用同一段资源等待作为阻塞依据。',
    },
  ],
  releaseChecks: [
    {
      id: 'REL-TTI-ACCEPT-01',
      name: '交互就绪发布检查',
      version: 'v2.4.0',
      checker: '赵刚',
      operationId: 'OP-TTI-QUERY-01',
      purpose: '以交互就绪查询请求与长任务的重叠区间作为本次发布的阻塞验收凭据',
    },
    {
      id: 'REL-RELEASE-ACCEPT-02',
      name: '事件处理发布检查',
      version: 'v2.4.0',
      checker: '陈晓',
      operationId: 'OP-RELEASE-EVENT-02',
      purpose: '以同一段资源等待的长任务重叠作为本次发布的阻塞验收凭据',
    },
  ],
  credential: {
    id: 'CB-RW-TTI-QUERY-001',
    waitId: 'RW-TTI-QUERY-001',
    overlapIds: ['OV-0001', 'OV-0002'],
    uniqueBlockMs: 860,
    statement:
      '阻塞凭据 CB-RW-TTI-QUERY-001 对应 RW-TTI-QUERY-001 与两段长任务的全部物理重叠区间（OV-0001=280ms、OV-0002=580ms，去重合计 860ms）；同一段等待被两个操作引用，但可结算的完整阻塞凭据只有这一份。',
  },
}

export const DEFAULT_OWNER_ID = 'OP-TTI-QUERY-01'

export function getTrace(): AttributionTrace {
  return ATTRIBUTION_TRACE
}

export function getWait(waitId: string): AttributionTrace['waits'][number] {
  const wait = ATTRIBUTION_TRACE.waits.find((item) => item.id === waitId)
  if (!wait) throw new Error(`没有找到资源等待区间 ${waitId}`)
  return wait
}

export function getOperation(operationId: string): AttributionTrace['operations'][number] {
  const op = ATTRIBUTION_TRACE.operations.find((item) => item.id === operationId)
  if (!op) throw new Error(`没有找到操作复核请求 ${operationId}`)
  return op
}

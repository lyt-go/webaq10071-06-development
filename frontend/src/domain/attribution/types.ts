/**
 * 浏览器资源时序 · 长任务归因的领域类型。
 *
 * 所有时间均为相对于页面时间原点（navigationStart / timeOrigin）的毫秒数，
 * 与 PerformanceResourceTiming、PerformanceLongTaskTiming 的时间基一致。
 */

/** 闭区间/半开区间统一用 [start, end] 表示，长度为 end - start。 */
export interface Interval {
  start: number
  end: number
}

/** 资源等待区间（一次请求从发起至响应结束的完整等待）。 */
export interface ResourceWait extends Interval {
  id: string
  /** 资源/请求名称，例如「交互就绪查询请求」。 */
  name: string
  /** 请求 URL（对应 PerformanceResourceTiming.name）。 */
  url: string
  /** 发起方式，对应 initiatorType。 */
  initiatorType: string
  /** 资源时序中的网络阶段（DNS/TCP/TLS/首字节/下载等）。 */
  phases: ResourcePhase[]
  /** 发起该请求的操作编号。 */
  originOperationId: string
}

export interface ResourcePhase extends Interval {
  key: string
  label: string
}

/** 真实发生的长任务（PerformanceObserver longtask 条目对应的复核基线）。 */
export interface LongTask extends Interval {
  id: string
  /** 长任务持续时长（毫秒），等于 end - start。 */
  duration: number
  /** 长任务本身在做什么（归因描述）。 */
  name: string
  /** LongTask 归因容器信息（TaskAttributionTiming）。 */
  container: {
    type: string
    name: string
    src: string
  }
}

/** 资源等待与长任务的一段真实重叠依据。 */
export interface OverlapSegment extends Interval {
  id: string
  waitId: string
  longTaskId: string
  /** 重叠发生时长（毫秒），等于 end - start。 */
  duration: number
}

/** 等待区间的一个归因切片：网络等待 或 确有主线程占用。 */
export interface WaitSlice extends Interval {
  id: string
  kind: 'network' | 'main-thread'
  label: string
  duration: number
  /** 判定依据（长任务编号 / 资源阶段）。 */
  basis: string
}

/** 一次操作复核请求（业务操作引用资源等待作为阻塞依据）。 */
export interface ReviewOperation {
  id: string
  /** 业务登记编号。 */
  code: string
  name: string
  /** origin = 发起请求的原操作；affected = 后来实际受到主线程等待影响的操作。 */
  role: 'origin' | 'affected'
  roleLabel: string
  moduleKey: 'tti' | 'event'
  moduleName: string
  action: string
  owner: string
  /** 复核组名称。 */
  group: string
  /** 组内允许值（毫秒）：归因等待超过它即判定超标。 */
  groupAllowanceMs: number
  /** 引用的同一个资源等待编号。 */
  referencedWaitId: string
  /** 后续受影响操作自身的事件窗口（点击捕获 → 长任务结束后才派发）。 */
  eventWindow?: EventWindow
  /** 关联的独立发布检查编号。 */
  releaseCheckId: string
  note: string
}

export interface EventWindow extends Interval {
  eventType: string
  target: string
  /** 事件捕获时刻（用户输入发生）。 */
  captureAt: number
  /** 事件实际被派发处理的时刻。 */
  dispatchAt: number
  /** 事件处理函数自身耗时。 */
  processMs: number
}

/** 两次相互独立的发布检查。 */
export interface ReleaseCheck {
  id: string
  name: string
  version: string
  checker: string
  operationId: string
  purpose: string
}

/** 一份可结算的阻塞凭据：与物理重叠依据一一对应，不能被两个操作重复领取。 */
export interface BlockingCredential {
  id: string
  waitId: string
  overlapIds: string[]
  /** 去重后的真实主线程重叠合计（毫秒）。 */
  uniqueBlockMs: number
  statement: string
}

/** 事件处理复核结论。 */
export interface ReviewVerdict {
  operationId: string
  waitId: string
  group: string
  allowanceMs: number
  /** 本次复核依据的归因等待时长（同一资源等待的去重重叠合计）。 */
  measuredBlockMs: number
  exceeded: boolean
  /** 超出允许值的毫秒数（未超标为 0 或负值展示）。 */
  overBy: number
  conclusion: string
}

/** 某个操作当前对阻塞凭据的主张关系。 */
export interface OperationClaim {
  operationId: string
  relation: 'credential-owner' | 'verified-only' | 'unsettled'
  relationLabel: string
  /** 该操作仍可核对的真实等待时长（永远等于重叠依据合计，不随结算改变）。 */
  verifiableWaitMs: number
  /** 结算后可作为自己完整阻塞验收的时长；非归属方为 0。 */
  settledBlockMs: number
  /** 关联发布检查在实际发布时的受理状态。 */
  releaseStatus: 'accepted-full-block' | 'evidence-check-only' | 'waiting-settlement'
  releaseStatusLabel: string
  message: string
}

/** 整页（单次页面时序）合计结果。 */
export interface PageAggregation {
  traceId: string
  waitCount: number
  operationReferenceCount: number
  releaseCheckCount: number
  /** 物理重叠区间数量（按重叠身份去重后的段数）。 */
  physicalOverlapCount: number
  /** 两个操作各自申领时的口径合计（存在重复，仅作对照）。 */
  rawClaimSumMs: number
  /** 整页合计：同一个重叠区间只算一次后的主线程占用。 */
  dedupMainThreadMs: number
  /** 网络等待合计（无长任务重叠的切片）。 */
  networkWaitMs: number
  /** 资源等待总时长。 */
  totalWaitMs: number
  credentialCount: number
  settledCredentialCount: number
  ownerOperationId: string | null
  ownerOperationName: string | null
  /** 被规则拦截的重复完整阻塞领取次数。 */
  duplicateClaimBlocked: number
  overlapSegments: OverlapSegment[]
}

export interface ReviewRecord {
  reviewedAt: string
  measuredBlockMs: number
  allowanceMs: number
  exceeded: boolean
  conclusion: string
}

export interface SettlementLogEntry {
  at: string
  kind: 'settle' | 'clear' | 'review'
  text: string
}

export interface AttributionState {
  version: 1
  /** 阻塞凭据当前归属的操作；null 表示回到待结算。 */
  ownerId: string | null
  settledAt: string | null
  reviews: Record<string, ReviewRecord>
  logs: SettlementLogEntry[]
}

export interface AttributionTrace {
  traceId: string
  pagePath: string
  environment: string
  build: string
  browser: string
  capturedAt: string
  timeBase: string
  waits: ResourceWait[]
  longTasks: LongTask[]
  operations: ReviewOperation[]
  releaseChecks: ReleaseCheck[]
  credential: BlockingCredential
}

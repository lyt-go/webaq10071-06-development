import {
  ATTRIBUTION_TRACE,
  DEFAULT_OWNER_ID,
  getOperation,
  getWait,
} from './scenario'
import type {
  AttributionState,
  Interval,
  LongTask,
  OperationClaim,
  OverlapSegment,
  PageAggregation,
  ReviewRecord,
  ReviewVerdict,
  ResourceWait,
  WaitSlice,
} from './types'

// ========== 区间几何：重叠、合并、补集、去重合计 ==========

/** 两个区间的交集；不相交返回 null。端点相接（如 [a,b] 与 [b,c]）不算重叠。 */
export function intersectIntervals(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start, b.start)
  const end = Math.min(a.end, b.end)
  return end > start ? { start, end } : null
}

export function intervalDuration(interval: Interval): number {
  return Math.max(0, interval.end - interval.start)
}

/** 排序并合并相交/相接区间，返回互不相交的并集区间。 */
export function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = intervals
    .map((item) => ({ start: item.start, end: item.end }))
    .filter((item) => item.end > item.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)
  const merged: Interval[] = []
  for (const current of sorted) {
    const last = merged[merged.length - 1]
    if (last && current.start <= last.end) {
      last.end = Math.max(last.end, current.end)
    } else {
      merged.push({ ...current })
    }
  }
  return merged
}

/** 区间并集的总长度（天然去重：重叠部分只算一次）。 */
export function unionDuration(intervals: Interval[]): number {
  return mergeIntervals(intervals).reduce((sum, item) => sum + intervalDuration(item), 0)
}

/** 在 [range.start, range.end] 内减去 occupied（任意重叠区间），返回剩余切片。 */
export function complementSlices(range: Interval, occupied: Interval[]): Interval[] {
  const blocked = mergeIntervals(occupied).filter(
    (item) => item.end > range.start && item.start < range.end,
  )
  const result: Interval[] = []
  let cursor = range.start
  for (const block of blocked) {
    const clippedStart = Math.max(block.start, range.start)
    const clippedEnd = Math.min(block.end, range.end)
    if (clippedStart > cursor) result.push({ start: cursor, end: clippedStart })
    cursor = Math.max(cursor, clippedEnd)
  }
  if (cursor < range.end) result.push({ start: cursor, end: range.end })
  return result
}

// ========== 资源等待 × 长任务归因 ==========

export interface WaitAttribution {
  wait: ResourceWait
  longTasks: LongTask[]
  /** 每个长任务与等待区间的重叠依据（按开始时刻排序，带稳定编号）。 */
  overlaps: OverlapSegment[]
  /** 重叠区间的并集（合并后，用于去重计时）。 */
  mainThreadIntervals: Interval[]
  /** 去重后的主线程占用毫秒。 */
  mainThreadMs: number
  /** 等待内无长任务重叠的网络切片。 */
  networkIntervals: Interval[]
  /** 网络等待合计毫秒。 */
  networkMs: number
  /** 资源等待全长。 */
  totalWaitMs: number
  /** 与该等待真实重叠的长任务数量（本例为 2）。 */
  overlappingLongTaskCount: number
  /** 归因切片表（时间顺序，含类型与依据）。 */
  slices: WaitSlice[]
}

export function attributeWait(
  wait: ResourceWait,
  longTasks: LongTask[] = ATTRIBUTION_TRACE.longTasks,
): WaitAttribution {
  const overlaps: OverlapSegment[] = []
  for (const task of longTasks) {
    const hit = intersectIntervals(wait, task)
    if (hit) {
      overlaps.push({
        id: `OV-${String(overlaps.length + 1).padStart(4, '0')}`,
        waitId: wait.id,
        longTaskId: task.id,
        start: hit.start,
        end: hit.end,
        duration: intervalDuration(hit),
      })
    }
  }
  overlaps.sort((a, b) => a.start - b.start)
  // 编号按时间顺序重新固化，保证 OV-0001/OV-0002 与叙事一致。
  overlaps.forEach((segment, index) => {
    segment.id = `OV-${String(index + 1).padStart(4, '0')}`
  })

  const mainThreadIntervals = mergeIntervals(overlaps)
  const mainThreadMs = unionDuration(overlaps)
  const networkIntervals = complementSlices(wait, overlaps)
  const networkMs = networkIntervals.reduce((sum, item) => sum + intervalDuration(item), 0)
  const totalWaitMs = intervalDuration(wait)

  const taskById = new Map(longTasks.map((task) => [task.id, task]))
  const slices: WaitSlice[] = [
    ...overlaps.map<WaitSlice>((segment) => {
      const task = taskById.get(segment.longTaskId)
      return {
        id: segment.id,
        kind: 'main-thread',
        label: `主线程占用 · ${segment.longTaskId}`,
        start: segment.start,
        end: segment.end,
        duration: segment.duration,
        basis: `资源等待 ${wait.id} 与长任务 ${segment.longTaskId}（${task?.name ?? '长任务'}）的真实重叠`,
      }
    }),
    ...networkIntervals.map<WaitSlice>((item, index) => ({
      id: `NET-${String(index + 1).padStart(4, '0')}`,
      kind: 'network',
      label: `网络等待 · NET-${String(index + 1).padStart(4, '0')}`,
      start: item.start,
      end: item.end,
      duration: intervalDuration(item),
      basis: '资源时序切片：该时间段内没有任何长任务与请求等待重叠，耗时落在排队/DNS/TCP/TLS/首字节/下载等网络阶段',
    })),
  ].sort((a, b) => a.start - b.start)

  return {
    wait,
    longTasks,
    overlaps,
    mainThreadIntervals,
    mainThreadMs,
    networkIntervals,
    networkMs,
    totalWaitMs,
    overlappingLongTaskCount: overlaps.length,
    slices,
  }
}

export function canonicalAttribution(waitId: string = ATTRIBUTION_TRACE.waits[0].id): WaitAttribution {
  return attributeWait(getWait(waitId), ATTRIBUTION_TRACE.longTasks)
}

// ========== 事件处理复核：是否超过组内允许值 ==========

export function reviewOperation(operationId: string): ReviewVerdict {
  const operation = getOperation(operationId)
  const attribution = canonicalAttribution(operation.referencedWaitId)
  const measuredBlockMs = attribution.mainThreadMs
  const exceeded = measuredBlockMs > operation.groupAllowanceMs
  const overBy = measuredBlockMs - operation.groupAllowanceMs
  const conclusion = exceeded
    ? `归因主线程等待 ${measuredBlockMs}ms 超过「${operation.group}」组内允许值 ${operation.groupAllowanceMs}ms（超出 ${overBy}ms），这次等待构成可核验的阻塞依据`
    : `归因主线程等待 ${measuredBlockMs}ms 未超过「${operation.group}」组内允许值 ${operation.groupAllowanceMs}ms`
  return {
    operationId,
    waitId: operation.referencedWaitId,
    group: operation.group,
    allowanceMs: operation.groupAllowanceMs,
    measuredBlockMs,
    exceeded,
    overBy,
    conclusion,
  }
}

// ========== 凭据主张与结算关系 ==========

export function getOperationClaim(
  operationId: string,
  state: AttributionState,
): OperationClaim {
  const operation = getOperation(operationId)
  const verdict = reviewOperation(operationId)
  const attribution = canonicalAttribution(operation.referencedWaitId)
  const verifiableWaitMs = attribution.mainThreadMs

  if (state.ownerId === operation.id) {
    return {
      operationId,
      relation: 'credential-owner',
      relationLabel: '阻塞凭据归属方（可结算）',
      verifiableWaitMs,
      settledBlockMs: verifiableWaitMs,
      releaseStatus: 'accepted-full-block',
      releaseStatusLabel: `关联发布检查 ${operation.releaseCheckId}：阻塞验收已受理`,
      message: `事件处理复核确认本次等待超过组内允许值（${verdict.measuredBlockMs}ms ＞ ${verdict.allowanceMs}ms），阻塞凭据 ${ATTRIBUTION_TRACE.credential.id} 已结算给本操作；发布时可将领用的 ${verifiableWaitMs}ms 作为自己的完整阻塞验收。`,
    }
  }

  if (state.ownerId) {
    const owner = getOperation(state.ownerId)
    const attributionForMessage = canonicalAttribution(operation.referencedWaitId)
    return {
      operationId,
      relation: 'verified-only',
      relationLabel: '仅可核对（凭据已归属另一操作）',
      verifiableWaitMs,
      settledBlockMs: 0,
      releaseStatus: 'evidence-check-only',
      releaseStatusLabel: `关联发布检查 ${operation.releaseCheckId}：仅核对证据，不重复领取`,
      message: `本操作仍能核对这段真实等待：可沿浏览器资源时序查到 ${attributionForMessage.overlaps.length} 段重叠、${verifiableWaitMs}ms 主线程占用与 ${attributionForMessage.networkMs}ms 网络等待依据；但同一份可结算的阻塞凭据已结算给「${owner.name}（${owner.id}）」，实际发布时不能再把同一段重叠领取为自己的完整阻塞。`,
    }
  }

  return {
    operationId,
    relation: 'unsettled',
    relationLabel: '待结算（两个操作竞争同一份凭据）',
    verifiableWaitMs,
    settledBlockMs: 0,
    releaseStatus: 'waiting-settlement',
    releaseStatusLabel: `关联发布检查 ${operation.releaseCheckId}：等待凭据归属`,
    message: `复核已判定 ${verdict.conclusion}；同一份阻塞凭据只能结算给一个操作，请在结算面板选择采用发起请求的原操作或后来受影响的操作。`,
  }
}

// ========== 整页合计：同一重叠区间只算一次 ==========

export function buildPageAggregation(state: AttributionState): PageAggregation {
  const trace = ATTRIBUTION_TRACE
  const attribution = canonicalAttribution()

  // 以重叠区间的物理身份（OV 编号 / start-end）去重，而不是按操作引用次数累加。
  const seen = new Map<string, OverlapSegment>()
  for (const segment of attribution.overlaps) {
    const key = segment.id || `${segment.waitId}@${segment.start}-${segment.end}`
    if (!seen.has(key)) seen.set(key, segment)
  }
  const uniqueOverlaps = [...seen.values()]
  const dedupMainThreadMs = unionDuration(uniqueOverlaps)

  // 两个操作各自都想把同一段 860ms 领为完整阻塞 → 原始申领口径合计 1720ms。
  const rawClaimSumMs = trace.operations.reduce(
    (sum, op) => sum + canonicalAttribution(op.referencedWaitId).mainThreadMs,
    0,
  )

  const settledCount = state.ownerId ? 1 : 0
  const owner = state.ownerId ? getOperation(state.ownerId) : null
  // 两次发布检查都申请同一份凭据；结算后恰好一次完整领取被受理，另一次被拦截。
  const duplicateClaimBlocked = state.ownerId ? trace.operations.length - 1 : 0

  return {
    traceId: trace.traceId,
    waitCount: trace.waits.length,
    operationReferenceCount: trace.operations.length,
    releaseCheckCount: trace.releaseChecks.length,
    physicalOverlapCount: mergeIntervals(uniqueOverlaps).length,
    rawClaimSumMs,
    dedupMainThreadMs,
    networkWaitMs: attribution.networkMs,
    totalWaitMs: attribution.totalWaitMs,
    credentialCount: 1,
    settledCredentialCount: settledCount,
    ownerOperationId: state.ownerId,
    ownerOperationName: owner ? `${owner.name}（${owner.id}）` : null,
    duplicateClaimBlocked,
    overlapSegments: uniqueOverlaps,
  }
}

// ========== 状态归约（结算 / 复核 / 重置） ==========

export function buildSeedReviews(): Record<string, ReviewRecord> {
  const reviews: Record<string, ReviewRecord> = {}
  for (const op of ATTRIBUTION_TRACE.operations) {
    const verdict = reviewOperation(op.id)
    reviews[op.id] = {
      reviewedAt:
        op.role === 'origin'
          ? '2026-12-11T10:26:08+08:00'
          : '2026-12-11T10:29:41+08:00',
      measuredBlockMs: verdict.measuredBlockMs,
      allowanceMs: verdict.allowanceMs,
      exceeded: verdict.exceeded,
      conclusion: verdict.conclusion,
    }
  }
  return reviews
}

export function createDefaultState(): AttributionState {
  const settledAt = '2026-12-11T10:31:00+08:00'
  const owner = getOperation(DEFAULT_OWNER_ID)
  return {
    version: 1,
    ownerId: DEFAULT_OWNER_ID,
    settledAt,
    reviews: buildSeedReviews(),
    logs: [
      {
        at: settledAt,
        kind: 'settle',
        text: `按题述第一种采用路径，阻塞凭据 ${ATTRIBUTION_TRACE.credential.id} 先结算给发起请求的原操作「${owner.name}（${owner.id}）」；另一操作保留真实等待核对权。`,
      },
    ],
  }
}

export function settleOwner(previous: AttributionState, ownerId: string): AttributionState {
  const owner = getOperation(ownerId)
  const now = new Date().toISOString()
  const switched = previous.ownerId && previous.ownerId !== ownerId
  const text = switched
    ? `改按另一种采用路径：阻塞凭据 ${ATTRIBUTION_TRACE.credential.id} 的归属从 ${previous.ownerId} 改结算给「${owner.name}（${owner.id}）」；原归属操作转为仅可核对。`
    : `阻塞凭据 ${ATTRIBUTION_TRACE.credential.id} 结算给「${owner.name}（${owner.id}）」（${owner.roleLabel}）；同一重叠区间在整页合计中仍只计一次。`
  return {
    ...previous,
    ownerId,
    settledAt: now,
    logs: [{ at: now, kind: 'settle' as const, text }, ...previous.logs].slice(0, 30),
  }
}

export function clearOwner(previous: AttributionState): AttributionState {
  const now = new Date().toISOString()
  return {
    ...previous,
    ownerId: null,
    settledAt: null,
    logs: [
      {
        at: now,
        kind: 'clear' as const,
        text: '已清除凭据归属，回到待结算状态；两个操作仍可各自复核同一段真实等待。',
      },
      ...previous.logs,
    ].slice(0, 30),
  }
}

export function recordReview(previous: AttributionState, operationId: string): AttributionState {
  const verdict = reviewOperation(operationId)
  const now = new Date().toISOString()
  const record: ReviewRecord = {
    reviewedAt: now,
    measuredBlockMs: verdict.measuredBlockMs,
    allowanceMs: verdict.allowanceMs,
    exceeded: verdict.exceeded,
    conclusion: verdict.conclusion,
  }
  const op = getOperation(operationId)
  return {
    ...previous,
    reviews: { ...previous.reviews, [operationId]: record },
    logs: [
      {
        at: now,
        kind: 'review' as const,
        text: `事件处理复核「${op.name}（${operationId}）」：${verdict.conclusion}`,
      },
      ...previous.logs,
    ].slice(0, 30),
  }
}

/** 生成可下载/可导出的完整归因报告（纯数据，便于相关人留档）。 */
export function buildAttributionReport(state: AttributionState) {
  return {
    reportVersion: 1,
    generatedAt: new Date().toISOString(),
    trace: ATTRIBUTION_TRACE,
    attribution: canonicalAttribution(),
    verdicts: ATTRIBUTION_TRACE.operations.map((op) => reviewOperation(op.id)),
    claims: ATTRIBUTION_TRACE.operations.map((op) => getOperationClaim(op.id, state)),
    pageAggregation: buildPageAggregation(state),
    settlement: state,
  }
}

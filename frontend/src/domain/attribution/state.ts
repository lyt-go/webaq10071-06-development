import { ref } from 'vue'

import {
  buildAttributionReport,
  buildPageAggregation,
  clearOwner,
  createDefaultState,
  getOperationClaim,
  recordReview as reduceReview,
  settleOwner,
} from './engine'
import { ATTRIBUTION_TRACE, getOperation } from './scenario'
import { timingCollector } from '@/perf/timing-collector'
import type { AttributionState } from './types'

/**
 * 归因复核状态独立持久化在单独的 localStorage 键里，
 * 与工作台业务数据 load-timeline:entries 互不影响。
 */
export const ATTRIBUTION_STORAGE_KEY = 'load-timeline:attribution-state:v1'

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function loadState(): AttributionState {
  const fallback = createDefaultState()
  if (typeof window === 'undefined' || !window.localStorage) return fallback
  try {
    const raw = window.localStorage.getItem(ATTRIBUTION_STORAGE_KEY)
    if (!raw) {
      window.localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(fallback))
      return fallback
    }
    const parsed = JSON.parse(raw) as Partial<AttributionState>
    // 合并默认值，保证旧版本/手工清字段后页面仍完整。
    return {
      ...fallback,
      ...parsed,
      reviews: { ...fallback.reviews, ...(parsed.reviews ?? {}) },
      logs: Array.isArray(parsed.logs) && parsed.logs.length > 0 ? parsed.logs : fallback.logs,
    }
  } catch {
    return fallback
  }
}

function persist(state: AttributionState): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // 存储不可用时仅保留内存态，不阻断复核操作。
  }
}

/** 模块级单例响应式状态：专属页面与嵌入工作台的面板共享同一份结算关系。 */
export const attributionState = ref<AttributionState>(loadState())

function commit(next: AttributionState): void {
  attributionState.value = next
  persist(next)
}

export function chooseOwner(ownerId: string): void {
  commit(settleOwner(attributionState.value, ownerId))
}

export function chooseClearOwner(): void {
  commit(clearOwner(attributionState.value))
}

export function submitEventReview(operationId: string): void {
  commit(reduceReview(attributionState.value, operationId))
}

export function resetAttributionState(): void {
  const next = createDefaultState()
  commit(next)
}

export function clearAttributionStorage(): void {
  try {
    window.localStorage.removeItem(ATTRIBUTION_STORAGE_KEY)
  } catch {
    /* noop */
  }
  attributionState.value = createDefaultState()
}

/** 供 Playwright / 相关人脚本直接复核的编程接口（挂在 window 上）。 */
export interface AttributionApi {
  trace: typeof ATTRIBUTION_TRACE
  getState: () => AttributionState
  getPageAggregation: () => ReturnType<typeof buildPageAggregation>
  getClaim: (operationId: string) => ReturnType<typeof getOperationClaim>
  settle: (ownerId: string) => AttributionState
  clearSettlement: () => AttributionState
  review: (operationId: string) => AttributionState
  reset: () => AttributionState
  report: () => ReturnType<typeof buildAttributionReport>
  collector: typeof timingCollector
}

export const attributionApi: AttributionApi = {
  trace: ATTRIBUTION_TRACE,
  getState: () => cloneJson(attributionState.value),
  getPageAggregation: () => cloneJson(buildPageAggregation(attributionState.value)),
  getClaim: (operationId: string) => cloneJson(getOperationClaim(operationId, attributionState.value)),
  settle: (ownerId: string) => {
    const next = settleOwner(attributionState.value, ownerId)
    commit(next)
    return cloneJson(next)
  },
  clearSettlement: () => {
    const next = clearOwner(attributionState.value)
    commit(next)
    return cloneJson(next)
  },
  review: (operationId: string) => {
    const next = reduceReview(attributionState.value, operationId)
    commit(next)
    return cloneJson(next)
  },
  reset: () => {
    const next = createDefaultState()
    commit(next)
    return cloneJson(next)
  },
  report: () => cloneJson(buildAttributionReport(attributionState.value)),
  collector: timingCollector,
}

if (typeof window !== 'undefined') {
  const globalWindow = window as unknown as Record<string, unknown>
  // 主接口名 + 两个便于复核脚本发现的别名，指向同一份状态与计算。
  globalWindow.__TIMING_ATTRIBUTION__ = attributionApi
  globalWindow.__LONG_TASK_ATTRIBUTION__ = attributionApi
  globalWindow.__ATTRIBUTION_API__ = attributionApi
}

export { getOperation }

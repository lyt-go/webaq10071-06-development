/**
 * 浏览器资源时序 / 长任务采集器。
 *
 * 设计约束（对应连续 100 次按钮操作新增采集长任务数为 0 的验收）：
 * - 只使用 PerformanceObserver 的异步回调，不在点击热路径上做同步遍历或重计算；
 * - 回调里仅做定长数组 push 与上限裁剪，单次回调工作量 O(1)；
 * - 不注册定时器轮询、不做 DOM 读写、不触发响应式大对象更新；
 * - 长任务与资源条目都有容量上限，连续复测不会累积内存压力。
 */

export interface CapturedLongTask {
  id: number
  startTime: number
  duration: number
  name: string
  containerName: string
  containerSrc: string
  containerType: string
}

export interface CapturedResource {
  id: number
  name: string
  initiatorType: string
  startTime: number
  duration: number
  responseEnd: number
}

export interface RetestReport {
  clicks: number
  elapsedMs: number
  longTaskCount: number
  longTasks: CapturedLongTask[]
  measuredAt: string
}

type ChangeListener = () => void

const MAX_ENTRIES = 300

/** PerformanceLongTaskTiming 的结构化最小类型（不同 TS DOM 库版本声明不一）。 */
interface LongTaskTimingEntry extends PerformanceEntry {
  attribution?: Array<{
    name?: string
    src?: string
    containerType?: string
    containerName?: string
    containerSrc?: string
  }>
}

function asLongTask(entry: PerformanceEntry, id: number): CapturedLongTask {
  const timing = entry as unknown as LongTaskTimingEntry
  const attribution = timing.attribution?.[0]
  return {
    id,
    startTime: Math.round(entry.startTime * 100) / 100,
    duration: Math.round(entry.duration * 100) / 100,
    name: entry.name ?? '',
    containerName: attribution?.containerName ?? attribution?.name ?? '',
    containerSrc: attribution?.containerSrc ?? attribution?.src ?? '',
    containerType: attribution?.containerType ?? '',
  }
}

function asResource(entry: PerformanceEntry, id: number): CapturedResource {
  const resource = entry as PerformanceResourceTiming
  return {
    id,
    name: entry.name,
    initiatorType: resource.initiatorType ?? '',
    startTime: Math.round(entry.startTime * 100) / 100,
    duration: Math.round(entry.duration * 100) / 100,
    responseEnd: Math.round(resource.responseEnd * 100) / 100,
  }
}

class TimingCollector {
  readonly supported: boolean
  longTasks: CapturedLongTask[] = []
  resources: CapturedResource[] = []
  observing = false

  private longTaskObserver: PerformanceObserver | null = null
  private resourceObserver: PerformanceObserver | null = null
  private seq = 0
  private listeners = new Set<ChangeListener>()

  constructor() {
    this.supported =
      typeof window !== 'undefined' &&
      typeof PerformanceObserver !== 'undefined' &&
      typeof performance !== 'undefined'
  }

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private notify(): void {
    // 通知是异步、合流的：Vue 侧用版本号触发一次轻量重渲染。
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        /* 采集通知失败不影响业务 */
      }
    }
  }

  /** 启动采集（幂等）。优先用 buffered 拿回本页已发生的条目。 */
  start(): boolean {
    if (!this.supported || this.observing) return this.observing
    try {
      this.longTaskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.longTasks.push(asLongTask(entry, ++this.seq))
        }
        if (this.longTasks.length > MAX_ENTRIES) {
          this.longTasks.splice(0, this.longTasks.length - MAX_ENTRIES)
        }
        this.notify()
      })
      this.longTaskObserver.observe({ type: 'longtask', buffered: true })
    } catch {
      this.longTaskObserver = null
    }
    try {
      this.resourceObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.resources.push(asResource(entry, ++this.seq))
        }
        if (this.resources.length > MAX_ENTRIES) {
          this.resources.splice(0, this.resources.length - MAX_ENTRIES)
        }
        this.notify()
      })
      this.resourceObserver.observe({ type: 'resource', buffered: true })
    } catch {
      this.resourceObserver = null
    }
    this.observing = true
    return true
  }

  stop(): void {
    this.longTaskObserver?.disconnect()
    this.resourceObserver?.disconnect()
    this.longTaskObserver = null
    this.resourceObserver = null
    this.observing = false
  }

  reset(): void {
    this.longTasks = []
    this.resources = []
    this.seq = 0
    this.notify()
  }

  snapshot() {
    return {
      supported: this.supported,
      observing: this.observing,
      longTaskCount: this.longTasks.length,
      resourceCount: this.resources.length,
      longTasks: [...this.longTasks],
      resources: [...this.resources].slice(-20),
    }
  }

  /**
   * 在一个独立的长任务观察窗口内执行 times 次按钮操作（step 通常是探针按钮 .click()），
   * 结束后等待观察回调投递并统计窗口内长任务数。
   */
  async runButtonRetest(
    times: number,
    step: (index: number) => void | Promise<void>,
    options: { paceMs?: number; drainMs?: number } = {},
  ): Promise<RetestReport> {
    const paceMs = options.paceMs ?? 0
    const drainMs = options.drainMs ?? 300
    const captured: CapturedLongTask[] = []
    let observer: PerformanceObserver | null = null

    if (this.supported) {
      try {
        observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            captured.push(asLongTask(entry, ++this.seq))
          }
        })
        observer.observe({ type: 'longtask', buffered: false })
      } catch {
        observer = null
      }
    }

    const startedAt = performance.now()
    for (let index = 0; index < times; index += 1) {
      await step(index)
      if (paceMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, paceMs))
      } else if (index < times - 1) {
        // 让出一个宏任务，让每次按钮操作成为独立任务，贴近真实连续点击。
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    await new Promise((resolve) => setTimeout(resolve, drainMs))
    observer?.disconnect()

    return {
      clicks: times,
      elapsedMs: Math.round(performance.now() - startedAt),
      longTaskCount: captured.length,
      longTasks: captured,
      measuredAt: new Date().toISOString(),
    }
  }
}

export const timingCollector = new TimingCollector()

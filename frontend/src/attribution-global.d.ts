import type { AttributionApi } from './domain/attribution/state'

declare global {
  interface Window {
    /** 长任务归因复核的编程接口（供生产浏览器中的复核脚本 / 自动化复测调用）。 */
    __TIMING_ATTRIBUTION__?: AttributionApi
  }
}

export {}

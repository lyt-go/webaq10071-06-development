<template>
  <div class="attr-panel" data-testid="attribution-panel" :data-trace-id="trace.traceId">
    <!-- ========== 真实采集 + 100 次按钮连续复测 ========== -->
    <section class="attr-card" data-testid="collector-panel">
      <div class="attr-card-head">
        <div>
          <h3>浏览器资源时序中的长任务归因 · 真实采集与连续复测</h3>
          <p class="attr-hint">
            本面板实现浏览器资源时序中的<strong>长任务归因（Long-Task Attribution）</strong>：
            采集器基于 PerformanceObserver 异步记录 longtask / resource 条目，回调只做定长记录，
            不在按钮点击热路径上执行同步遍历。验收口径：使用生产版连续复测，连续 100 次按钮操作期间新增采集导致的长任务数为零。
          </p>
        </div>
        <div class="attr-actions">
          <button class="btn" data-testid="collector-restart" type="button" @click="restartCollector">
            重新采集
          </button>
          <button
            class="btn primary"
            data-testid="retest-100-run"
            type="button"
            :aria-busy="retestRunning"
            @click="runRetest"
          >
            {{ retestRunning ? '连续复测进行中…' : '连续复测 100 次按钮操作' }}
          </button>
        </div>
      </div>

      <div class="attr-kv-grid">
        <div class="attr-kv">
          <span>采集状态</span>
          <strong data-testid="collector-status">{{ collectorStatusText }}</strong>
        </div>
        <div class="attr-kv">
          <span>本页已采集长任务</span>
          <strong data-testid="captured-longtask-count">{{ collectorSnapshot.longTaskCount }}</strong>
        </div>
        <div class="attr-kv">
          <span>本页已采集资源时序</span>
          <strong data-testid="captured-resource-count">{{ collectorSnapshot.resourceCount }}</strong>
        </div>
        <div class="attr-kv">
          <span>探针按钮点击计数</span>
          <strong data-testid="probe-count">{{ probeCount }}</strong>
        </div>
      </div>

      <div class="attr-retest-row">
        <button
          ref="probeButtonRef"
          class="btn attr-probe-btn"
          data-testid="retest-probe"
          type="button"
          @click="onProbeClick"
        >
          复测探针按钮（可连续点击，已点 {{ probeCount }} 次）
        </button>
        <p class="attr-retest-result" data-testid="retest-result" aria-live="polite">
          <template v-if="retestReport">
            连续 {{ retestReport.clicks }} 次按钮操作完成，独立观察窗口内长任务数为
            <strong
              :class="retestReport.longTaskCount === 0 ? 'attr-ok-text' : 'attr-bad-text'"
              data-testid="retest-longtask-count"
            >{{ retestReport.longTaskCount }}</strong>
            ，复测耗时 {{ retestReport.elapsedMs }}ms。
            <span v-if="retestReport.longTaskCount === 0">满足「连续 100 次按钮操作期间新增采集导致的长任务数为零」。</span>
            <span v-else>窗口内捕获到长任务：{{ retestReport.longTasks.map((t) => `${t.duration}ms`).join('、') }}</span>
          </template>
          <template v-else>
            点击上方「连续复测 100 次按钮操作」自动执行；也可以由自动化脚本对
            <code>data-testid="retest-probe"</code> 探针按钮连续点击 100 次，并用独立 PerformanceObserver 计数。
          </template>
        </p>
      </div>
    </section>

    <!-- ========== 复核基线时序元信息 ========== -->
    <section class="attr-card" data-testid="trace-meta">
      <h3>复核基线：生产浏览器中的交互就绪查询时序</h3>
      <dl class="attr-meta-grid">
        <div><dt>时序编号</dt><dd data-testid="trace-id">{{ trace.traceId }}</dd></div>
        <div><dt>页面</dt><dd>{{ trace.pagePath }}</dd></div>
        <div><dt>运行环境</dt><dd>{{ trace.environment }} · {{ trace.build }}</dd></div>
        <div><dt>浏览器</dt><dd>{{ trace.browser }}</dd></div>
        <div><dt>采集时刻</dt><dd>{{ trace.capturedAt }}</dd></div>
        <div><dt>时间基</dt><dd>{{ trace.timeBase }}</dd></div>
      </dl>
      <p class="attr-hint">
        现有「交互就绪」模块只登记长任务数与阻塞因素；本面板沿真实浏览器时序，把资源等待区间与每一段长任务的
        <strong>重叠区间</strong> 归因到可核对的证据。
      </p>
    </section>

    <!-- ========== 时序图 ========== -->
    <section class="attr-card" data-testid="timing-diagram">
      <h3>资源等待 × 长任务 时序重叠图</h3>
      <div class="attr-diagram" data-testid="timing-diagram-canvas">
          <div class="attr-diagram-grid attr-axis-row">
            <div class="attr-diagram-label">时间轴</div>
            <div class="attr-track attr-axis-track">
              <span
                v-for="tick in AXIS_TICKS"
                :key="tick"
                class="attr-axis-tick"
                :class="{ 'attr-axis-tick-end': tick === AXIS_TICKS[AXIS_TICKS.length - 1] }"
                :style="{ left: pctStart(tick) }"
              >{{ tick }}</span>
              <span class="attr-axis-unit">ms</span>
            </div>
          </div>
          <div v-for="row in diagramRows" :key="row.key" class="attr-diagram-grid attr-diagram-row">
            <div class="attr-diagram-label" :title="row.label">{{ row.label }}</div>
            <div class="attr-track">
              <template v-for="bar in row.bars" :key="bar.id">
                <div
                  class="attr-bar"
                  :class="`attr-bar-${bar.kind}`"
                  :data-testid="`timeline-bar-${bar.id}`"
                  :style="{ left: pctStart(bar.start), width: pctWidth(bar.end - bar.start) }"
                  :title="`${bar.text}：[${bar.start}, ${bar.end}]ms`"
                >
                  <span>{{ bar.inside ? bar.text : bar.short }}</span>
                </div>
                <span
                  v-if="!bar.inside"
                  class="attr-bar-outlabel"
                  :data-testid="`bar-outlabel-${bar.id}`"
                  :style="{ left: `calc(${pctStart(bar.end)} + 6px)` }"
                >{{ bar.outLabel }}</span>
              </template>
            </div>
          </div>
      </div>
      <ul class="attr-legend" data-testid="diagram-legend">
        <li><span class="attr-swatch attr-swatch-wait" />资源等待区间</li>
        <li><span class="attr-swatch attr-swatch-longtask" />真实长任务（≥50ms）</li>
        <li><span class="attr-swatch attr-swatch-overlap" />资源 × 任务重叠归因（主线程占用）</li>
        <li><span class="attr-swatch attr-swatch-event" />后续操作事件等待窗</li>
      </ul>
      <p class="attr-hint" data-testid="diagram-fact">
        一个请求等待区间 <code>{{ attribution.wait.id }}</code>（[{{ attribution.wait.start }}, {{ attribution.wait.end }}]ms）中真实发生了
        <strong data-testid="diagram-longtask-count">{{ attribution.overlappingLongTaskCount }} 段长任务</strong>：
        <code>LT-0001</code> 280ms、<code>LT-0002</code> 580ms，对应重叠依据
        <code>OV-0001</code> 与 <code>OV-0002</code>。
      </p>
    </section>

    <!-- ========== 原请求归因：网络 vs 主线程 ========== -->
    <section class="attr-card" data-testid="original-request-attribution">
      <h3>原请求归因：哪些等待来自网络，哪些确有主线程占用</h3>
      <div class="attr-request-head">
        <div>
          <strong data-testid="request-url">{{ attribution.wait.url }}</strong>
          <span class="attr-hint">
            {{ attribution.wait.initiatorType }} · 等待区间 [{{ attribution.wait.start }}, {{ attribution.wait.end }}]ms ·
            全长 <strong data-testid="request-wait-total">{{ attribution.totalWaitMs }}ms</strong> ·
            发起操作 <code>{{ attribution.wait.originOperationId }}</code>（发起请求的原操作）
          </span>
        </div>
        <input
          v-model="evidenceFilter"
          class="attr-filter-input"
          data-testid="evidence-filter"
          type="search"
          placeholder="按区间编号 / 类型 / 依据检索"
          aria-label="检索重叠等待依据"
        />
      </div>

      <div class="attr-summary-cards">
        <article class="attr-mini-card attr-mini-network" data-testid="summary-network-card">
          <span>网络等待合计（无长任务重叠切片）</span>
          <strong data-testid="summary-network-ms">{{ attribution.networkMs }}ms</strong>
          <small>{{ attribution.networkIntervals.length }} 个切片：排队/DNS/TCP/TLS/首字节/下载</small>
        </article>
        <article class="attr-mini-card attr-mini-main" data-testid="summary-main-card">
          <span>主线程占用（重叠区间并集去重）</span>
          <strong data-testid="summary-mainthread-ms">{{ attribution.mainThreadMs }}ms</strong>
          <small>{{ attribution.overlaps.length }} 段重叠，来自 {{ attribution.overlappingLongTaskCount }} 段长任务</small>
        </article>
        <article class="attr-mini-card" data-testid="summary-closure-card">
          <span>闭合校验</span>
          <strong>{{ attribution.networkMs }} + {{ attribution.mainThreadMs }} = {{ attribution.totalWaitMs }}ms</strong>
          <small>两类切片按时间互斥铺满整个资源等待区间</small>
        </article>
      </div>

      <div class="table-scroll attr-table-scroll">
        <table class="data-table attr-slice-table">
          <thead>
            <tr>
              <th>区间编号</th>
              <th>归因类型</th>
              <th>开始(ms)</th>
              <th>结束(ms)</th>
              <th>时长(ms)</th>
              <th>实际等待依据</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="slice in filteredSlices"
              :key="slice.id"
              :data-testid="`slice-${slice.id}`"
              :data-kind="slice.kind"
            >
              <td><code>{{ slice.id }}</code></td>
              <td>
                <span class="attr-type-tag" :class="slice.kind === 'main-thread' ? 'attr-type-main' : 'attr-type-network'" data-testid="slice-type">
                  {{ slice.kind === 'main-thread' ? '主线程占用' : '网络等待' }}
                </span>
              </td>
              <td>{{ slice.start }}</td>
              <td>{{ slice.end }}</td>
              <td><strong>{{ slice.duration }}</strong></td>
              <td class="attr-basis-cell">{{ slice.basis }}</td>
            </tr>
            <tr v-if="!filteredSlices.length">
              <td colspan="6" class="empty-state">没有匹配「{{ evidenceFilter }}」的等待依据</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4 class="attr-subhead">资源时序网络阶段（PerformanceResourceTiming 口径）</h4>
      <div class="table-scroll attr-table-scroll">
        <table class="data-table" data-testid="resource-phases">
          <thead>
            <tr><th>阶段</th><th>开始(ms)</th><th>结束(ms)</th><th>耗时(ms)</th></tr>
          </thead>
          <tbody>
            <tr v-for="phase in attribution.wait.phases" :key="phase.key" :data-testid="`phase-${phase.key}`">
              <td>{{ phase.label }}</td>
              <td>{{ phase.start }}</td>
              <td>{{ phase.end }}</td>
              <td>{{ phase.end - phase.start }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ========== 两个操作复核请求 ========== -->
    <section class="attr-card" data-testid="operations-review">
      <h3>两次操作复核请求引用同一段资源等待</h3>
      <p class="attr-hint">
        同一个资源等待 <code>RW-TTI-QUERY-001</code> 被两个不同的操作复核请求引用，背后是两次相互独立的发布检查；
        事件处理复核分别对照各自复核组的<strong>组内允许值</strong>判定是否超标。
      </p>
      <div class="attr-op-grid">
        <article
          v-for="op in trace.operations"
          :key="op.id"
          class="attr-op-card"
          :data-testid="`operation-card-${op.id}`"
          :data-role="op.role"
        >
          <header class="attr-op-head">
            <div>
              <span
                class="attr-role-badge"
                :class="op.role === 'origin' ? 'attr-role-origin' : 'attr-role-affected'"
                data-testid="role-badge"
              >{{ op.roleLabel }}</span>
              <h4>{{ op.name }} <code>{{ op.code }}</code></h4>
            </div>
            <span class="attr-owner">负责人：{{ op.owner }}</span>
          </header>
          <p class="attr-op-note">{{ op.note }}</p>
          <dl class="attr-kv-list">
            <div><dt>操作编号</dt><dd data-testid="operation-id">{{ op.id }}</dd></div>
            <div><dt>所属模块 / 动作</dt><dd>{{ op.moduleName }}（{{ op.moduleKey }}）· {{ op.action }}</dd></div>
            <div><dt>复核组</dt><dd>{{ op.group }}</dd></div>
            <div>
              <dt>组内允许值</dt>
              <dd><strong data-testid="group-allowance">{{ op.groupAllowanceMs }}ms</strong></dd>
            </div>
            <div>
              <dt>引用资源等待</dt>
              <dd><span class="attr-wait-chip" data-testid="referenced-wait">{{ op.referencedWaitId }}</span></dd>
            </div>
            <div>
              <dt>归因等待（去重重叠）</dt>
              <dd><strong data-testid="measured-block">{{ verdictMap[op.id].measuredBlockMs }}ms</strong></dd>
            </div>
            <div>
              <dt>关联发布检查</dt>
              <dd data-testid="release-check-link">{{ op.releaseCheckId }} · {{ releaseName(op.releaseCheckId) }}</dd>
            </div>
            <div v-if="op.eventWindow">
              <dt>事件窗口</dt>
              <dd data-testid="event-window">
                {{ op.eventWindow.eventType }}（{{ op.eventWindow.target }}）：捕获 {{ op.eventWindow.captureAt }}ms →
                派发 {{ op.eventWindow.dispatchAt }}ms，输入等待 {{ op.eventWindow.dispatchAt - op.eventWindow.captureAt }}ms，
                处理 {{ op.eventWindow.processMs }}ms
              </dd>
            </div>
          </dl>

          <div
            class="attr-verdict"
            :class="verdictMap[op.id].exceeded ? 'attr-verdict-bad' : 'attr-verdict-ok'"
            :data-testid="`verdict-${op.id}`"
          >
            <strong>
              事件处理复核：{{ verdictMap[op.id].exceeded ? '这次等待超过组内允许值' : '这次等待未超过组内允许值' }}
            </strong>
            <span>{{ verdictMap[op.id].conclusion }}</span>
          </div>

          <div
            class="attr-claim"
            :class="`attr-claim-${claimMap[op.id].relation}`"
            :data-testid="`claim-${op.id}`"
          >
            <strong>{{ claimMap[op.id].relationLabel }}</strong>
            <span>{{ claimMap[op.id].message }}</span>
            <span class="attr-release-status" data-testid="release-status">{{ claimMap[op.id].releaseStatusLabel }}</span>
          </div>

          <div class="attr-op-actions">
            <button
              class="btn"
              :data-testid="`review-btn-${op.id}`"
              type="button"
              @click="submitEventReview(op.id)"
            >
              执行事件处理复核
            </button>
            <span
              v-if="state.reviews[op.id]"
              class="attr-review-time"
              :data-testid="`review-record-${op.id}`"
            >
              最近复核 {{ formatTime(state.reviews[op.id].reviewedAt) }} ·
              {{ state.reviews[op.id].exceeded ? '判定超标' : '判定未超标' }}
            </span>
          </div>
        </article>
      </div>

      <h4 class="attr-subhead" data-testid="release-checks-heading">
        两次独立发布检查（都希望把同一段重叠用作阻塞验收）
      </h4>
      <div class="attr-release-grid" data-testid="release-checks">
        <article
          v-for="check in trace.releaseChecks"
          :key="check.id"
          class="attr-release-card"
          :data-testid="`release-card-${check.id}`"
        >
          <h5>{{ check.id }} · {{ check.name }}（{{ check.version }}）</h5>
          <p>检查人：{{ check.checker }} ｜ 关联操作：{{ check.operationId }}</p>
          <p class="attr-hint">{{ check.purpose }}</p>
          <span
            class="attr-release-pill"
            :class="claimMap[check.operationId].releaseStatus"
            :data-testid="`release-pill-${check.id}`"
          >{{ claimMap[check.operationId].releaseStatusLabel }}</span>
        </article>
      </div>
    </section>

    <!-- ========== 凭据唯一结算 ========== -->
    <section class="attr-card attr-settlement" data-testid="settlement-panel">
      <h3>可结算阻塞凭据：二选一归属，不能重复领取</h3>
      <p class="attr-hint" data-testid="credential-summary">
        阻塞凭据 <code>{{ trace.credential.id }}</code> 与物理重叠依据一一对应
        （{{ trace.credential.overlapIds.join('、') }}，去重 {{ trace.credential.uniqueBlockMs }}ms）。
        交互就绪已定位实际重叠，事件处理只能确认<strong>其中一份</strong>可结算的阻塞凭据；
        可以先采用发起请求的原操作，或先采用后来实际受到主线程等待影响的那次操作。
      </p>
      <div class="attr-choice-grid">
        <button
          v-for="op in trace.operations"
          :key="op.id"
          type="button"
          class="attr-choice"
          :class="{ 'attr-choice-selected': state.ownerId === op.id }"
          :aria-pressed="state.ownerId === op.id"
          :data-testid="`settle-to-${op.id}`"
          @click="chooseOwner(op.id)"
        >
          <span class="attr-choice-radio" aria-hidden="true" />
          <span class="attr-choice-body">
            <strong>采用{{ op.roleLabel }}：{{ op.name }}</strong>
            <span class="attr-choice-id">{{ op.id }} ｜ 复核组「{{ op.group }}」组内允许值 {{ op.groupAllowanceMs }}ms ｜ 归因 {{ verdictMap[op.id].measuredBlockMs }}ms</span>
            <span class="attr-choice-policy">
              {{ op.role === 'origin'
                ? '路径一：先采用发起请求的原操作——资源等待由它发起，请求时序与重叠证据天然归属该操作。'
                : '路径二：先采用后来实际受到主线程等待影响的操作——它的点击事件被第二段长任务延迟，是主线程占用的直接承受方。' }}
            </span>
          </span>
          <span v-if="state.ownerId === op.id" class="attr-choice-current" data-testid="choice-current">当前结算归属</span>
        </button>
      </div>
      <div class="attr-settle-actions">
        <button class="btn ghost" data-testid="clear-settlement" type="button" @click="chooseClearOwner">
          清除归属（回到待结算）
        </button>
        <span class="attr-hint">点击任一采用路径立即结算并持久化；再次点击另一路径可改判归属，关系会在各操作卡片与整页结果中同步更新。</span>
      </div>
      <p class="attr-banner" aria-live="polite" data-testid="settlement-banner">{{ settlementBanner }}</p>
    </section>

    <!-- ========== 整页结果去重合计 ========== -->
    <section class="attr-card" data-testid="page-aggregation">
      <h3>整页结果 · 同一重叠区间只算一次</h3>
      <div class="stat-row attr-page-stats">
        <article class="stat-card" data-testid="page-op-refs-card">
          <span class="stat-label">引用同一等待的操作</span>
          <strong class="stat-value" data-testid="page-op-refs">{{ aggregation.operationReferenceCount }}</strong>
        </article>
        <article class="stat-card" data-testid="page-overlap-card">
          <span class="stat-label">物理重叠区间（去重段数）</span>
          <strong class="stat-value" data-testid="page-overlap-count">{{ aggregation.physicalOverlapCount }}</strong>
        </article>
        <article class="stat-card" data-testid="page-raw-card">
          <span class="stat-label">按两操作申领合计（重复口径）</span>
          <strong class="stat-value attr-warn-text" data-testid="page-raw-claim">{{ aggregation.rawClaimSumMs }}ms</strong>
        </article>
        <article class="stat-card attr-dedup-card" data-testid="page-dedup-card">
          <span class="stat-label">整页去重主线程占用</span>
          <strong class="stat-value attr-ok-text" data-testid="page-dedup-block-ms">{{ aggregation.dedupMainThreadMs }}ms</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">网络等待合计</span>
          <strong class="stat-value" data-testid="page-network-ms">{{ aggregation.networkWaitMs }}ms</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">可结算凭据 / 已结算</span>
          <strong class="stat-value" data-testid="page-credential-count">{{ aggregation.credentialCount }} / {{ aggregation.settledCredentialCount }}</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">重复完整阻塞领取拦截</span>
          <strong class="stat-value attr-warn-text" data-testid="page-duplicate-blocked">{{ aggregation.duplicateClaimBlocked }} 次</strong>
        </article>
        <article class="stat-card">
          <span class="stat-label">凭据当前归属</span>
          <strong class="stat-value attr-owner-value" data-testid="page-owner">{{ aggregation.ownerOperationName ?? '待结算' }}</strong>
        </article>
      </div>

      <div class="attr-dedup-chart" data-testid="dedup-chart">
        <div class="attr-dedup-row">
          <span class="attr-dedup-label">两操作各自申领（重复加成）</span>
          <div class="attr-dedup-track">
            <div class="attr-dedup-bar attr-dedup-raw" :style="{ width: dedupBarWidth(aggregation.rawClaimSumMs) }">
              {{ aggregation.rawClaimSumMs }}ms
            </div>
          </div>
        </div>
        <div class="attr-dedup-row">
          <span class="attr-dedup-label">整页合计（区间只算一次）</span>
          <div class="attr-dedup-track">
            <div class="attr-dedup-bar attr-dedup-dedup" :style="{ width: dedupBarWidth(aggregation.dedupMainThreadMs) }">
              {{ aggregation.dedupMainThreadMs }}ms
            </div>
          </div>
        </div>
      </div>
      <p class="attr-hint" data-testid="dedup-explanation">
        同一个重叠区间 <code>OV-0001</code>（280ms）与 <code>OV-0002</code>（580ms）被两个操作共同引用；
        整页合计按重叠区间的物理身份去重，只计 <strong>{{ aggregation.dedupMainThreadMs }}ms</strong>，
        不会按两个操作重复加成到 {{ aggregation.rawClaimSumMs }}ms。
      </p>
    </section>

    <!-- ========== 实际关系链 ========== -->
    <section class="attr-card" data-testid="evidence-chain">
      <h3>资源 — 任务 — 操作 — 发布 的实际关系链</h3>
      <ol class="attr-chain">
        <li v-for="step in chainSteps" :key="step.testid" :data-testid="step.testid">
          <span class="attr-chain-time">{{ step.time }}</span>
          <div>
            <strong>{{ step.title }}</strong>
            <p>{{ step.detail }}</p>
          </div>
        </li>
      </ol>
    </section>

    <!-- ========== 记录 / 导出 / 重置 ========== -->
    <section class="attr-card" data-testid="attribution-log-panel">
      <div class="attr-card-head">
        <div>
          <h3>复核与结算记录</h3>
          <p class="attr-hint">每次事件处理复核与归属变更都会追加记录，状态持久化在浏览器本地。</p>
        </div>
        <div class="attr-actions">
          <button class="btn" data-testid="export-attribution-json" type="button" @click="exportReport">
            导出归因依据 JSON
          </button>
          <button class="btn ghost" data-testid="reset-attribution" type="button" @click="resetAll">
            重置归因状态
          </button>
        </div>
      </div>
      <ul class="attr-log" data-testid="settlement-log">
        <li v-for="(log, index) in state.logs" :key="index" :data-testid="`log-${index}`">
          <time>{{ formatTime(log.at) }}</time>
          <span>{{ log.text }}</span>
        </li>
      </ul>
      <p class="attr-hint" data-testid="storage-key-hint">
        持久化键：<code>load-timeline:attribution-state:v1</code>；重置后恢复为默认基线——
        凭据先结算给发起请求的原操作 <code>OP-TTI-QUERY-01</code>。
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import {
  buildAttributionReport,
  buildPageAggregation,
  canonicalAttribution,
  getOperationClaim,
  reviewOperation,
} from '@/domain/attribution/engine'
import { ATTRIBUTION_TRACE } from '@/domain/attribution/scenario'
import {
  attributionState,
  chooseClearOwner,
  chooseOwner,
  resetAttributionState,
  submitEventReview,
} from '@/domain/attribution/state'
import { timingCollector, type RetestReport } from '@/perf/timing-collector'
import type { OperationClaim, ReviewVerdict } from '@/domain/attribution/types'

const trace = ATTRIBUTION_TRACE
const AXIS_TICKS = [0, 800, 1600, 2400, 3200]
const SCALE_MAX = 3200

const state = attributionState
const attribution = computed(() => canonicalAttribution())
const aggregation = computed(() => buildPageAggregation(attributionState.value))

const verdictMap = computed<Record<string, ReviewVerdict>>(() => {
  const entries = trace.operations.map((op) => {
    const verdict = reviewOperation(op.id)
    return [op.id, verdict] as const
  })
  return Object.fromEntries(entries) as Record<string, ReviewVerdict>
})
const claimMap = computed<Record<string, OperationClaim>>(() => {
  const entries = trace.operations.map((op) => {
    const claim = getOperationClaim(op.id, attributionState.value)
    return [op.id, claim] as const
  })
  return Object.fromEntries(entries) as Record<string, OperationClaim>
})

// ---------- 时序图几何 ----------
function pctStart(value: number): string {
  return `${(value / SCALE_MAX) * 100}%`
}
function pctWidth(duration: number): string {
  return `${Math.max((duration / SCALE_MAX) * 100, 0.8)}%`
}
function dedupBarWidth(value: number): string {
  const max = aggregation.value.rawClaimSumMs || 1
  return `${Math.max((value / max) * 100, 2)}%`
}

interface DiagramBar {
  id: string
  start: number
  end: number
  kind: 'wait' | 'longtask' | 'overlap' | 'event'
  /** 完整标签（用于 title 与宽条内文）。 */
  text: string
  /** 窄条内只显示时长。 */
  short: string
  /** 窄条外侧显示的编号标签。 */
  outLabel: string
  /** 条内是否放得下完整标签。 */
  inside: boolean
}
interface DiagramRow {
  key: string
  label: string
  bars: DiagramBar[]
}

function makeBar(
  id: string,
  start: number,
  end: number,
  kind: DiagramBar['kind'],
  text: string,
  outLabel = id,
): DiagramBar {
  const duration = end - start
  return {
    id,
    start,
    end,
    kind,
    text,
    short: `${duration}ms`,
    outLabel,
    inside: duration >= 460,
  }
}

const diagramRows = computed<DiagramRow[]>(() => {
  const attr = attribution.value
  return [
    {
      key: 'wait',
      label: `资源等待 ${attr.wait.id}`,
      bars: [
        makeBar(
          attr.wait.id,
          attr.wait.start,
          attr.wait.end,
          'wait',
          `请求等待 ${attr.totalWaitMs}ms`,
          attr.wait.id,
        ),
      ],
    },
    {
      key: 'longtasks',
      label: '等待区间内的两段长任务',
      bars: trace.longTasks.map((task) =>
        makeBar(task.id, task.start, task.end, 'longtask', `${task.id} ${task.duration}ms`),
      ),
    },
    {
      key: 'overlaps',
      label: '资源 × 任务 重叠归因',
      bars: attr.overlaps.map((segment) =>
        makeBar(segment.id, segment.start, segment.end, 'overlap', `${segment.id} ${segment.duration}ms`),
      ),
    },
    {
      key: 'event-window',
      label: '后来操作的事件等待窗',
      bars: trace.operations
        .filter((op) => op.eventWindow)
        .map((op) => {
          const window = op.eventWindow!
          return makeBar(
            `EVW-${op.id}`,
            window.captureAt,
            window.dispatchAt,
            'event',
            `${op.id} 点击等待 ${window.dispatchAt - window.captureAt}ms`,
            op.id,
          )
        }),
    },
  ]
})

// ---------- 依据检索 ----------
const evidenceFilter = ref('')
const filteredSlices = computed(() => {
  const keyword = evidenceFilter.value.trim().toLowerCase()
  if (!keyword) return attribution.value.slices
  return attribution.value.slices.filter((slice) =>
    [slice.id, slice.label, slice.kind === 'main-thread' ? '主线程占用' : '网络等待', slice.basis]
      .join(' ')
      .toLowerCase()
      .includes(keyword),
  )
})

// ---------- 采集器状态 ----------
const collectorTick = ref(0)
const collectorSnapshot = computed(() => {
  void collectorTick.value
  return timingCollector.snapshot()
})
const collectorStatusText = computed(() => {
  if (!timingCollector.supported) return '当前浏览器不支持 PerformanceObserver'
  return timingCollector.observing ? '采集中（异步 observer）' : '未启动'
})

function restartCollector(): void {
  timingCollector.stop()
  timingCollector.reset()
  timingCollector.start()
  collectorTick.value += 1
}

let unsubscribeCollector: (() => void) | null = null
onMounted(() => {
  timingCollector.start()
  collectorTick.value += 1
  unsubscribeCollector = timingCollector.subscribe(() => {
    collectorTick.value += 1
  })
})
onUnmounted(() => {
  unsubscribeCollector?.()
  unsubscribeCollector = null
})

// ---------- 100 次按钮连续复测 ----------
const probeButtonRef = ref<HTMLButtonElement | null>(null)
const probeCount = ref(0)
const retestRunning = ref(false)
const retestReport = ref<RetestReport | null>(null)

function onProbeClick(): void {
  probeCount.value += 1
}

async function runRetest(): Promise<void> {
  if (retestRunning.value) return
  retestRunning.value = true
  try {
    retestReport.value = await timingCollector.runButtonRetest(
      100,
      () => {
        probeButtonRef.value?.click()
      },
      { paceMs: 0, drainMs: 350 },
    )
  } finally {
    retestRunning.value = false
  }
}

// ---------- 结算横幅 / 关系链 / 工具 ----------
const settlementBanner = computed(() => {
  const agg = aggregation.value
  const credential = trace.credential
  if (!state.value.ownerId) {
    return '当前阻塞凭据待结算：两个操作仍可各自核对同一段真实等待；选择「采用发起请求的原操作」或「采用后来实际受到主线程等待影响的操作」后，仅一个操作能领取完整阻塞。'
  }
  const owner = trace.operations.find((op) => op.id === state.value.ownerId)
  const other = trace.operations.find((op) => op.id !== state.value.ownerId)
  if (!owner || !other) return ''
  return `已将唯一可结算阻塞凭据 ${credential.id} 结算给「${owner.name}（${owner.id}，${owner.roleLabel}）」：该操作可在实际发布时领取去重后的完整 ${agg.dedupMainThreadMs}ms 阻塞验收。另一个操作「${other.name}（${other.id}）」仍能核对这段真实等待（2 段重叠、${agg.dedupMainThreadMs}ms 主线程占用与 ${agg.networkWaitMs}ms 网络等待），但实际发布时不能再把同一重叠领取为自己的完整阻塞。整页合计同一重叠区间只算一次：${agg.dedupMainThreadMs}ms（对照重复申领口径 ${agg.rawClaimSumMs}ms）。`
})

const chainSteps = [
  {
    testid: 'chain-step-1',
    time: '1200ms',
    title: '发起请求的原操作',
    detail: 'OP-TTI-QUERY-01（交互就绪查询，负责人王鹏）发起 /api/perf/interaction-ready，资源等待 RW-TTI-QUERY-001 开始（[1200,3000]ms）。',
  },
  {
    testid: 'chain-step-2',
    time: '1320–1600ms',
    title: '第一段长任务落入等待区间',
    detail: 'LT-0001（/assets/tti-analyzer.js，280ms）真实发生，与资源等待重叠形成 OV-0001=280ms；交互就绪沿时序定位到第一段实际重叠，而不只是长任务计数。',
  },
  {
    testid: 'chain-step-3',
    time: '1900–2480ms',
    title: '第二段长任务落入等待区间',
    detail: 'LT-0002（/assets/release-guard.js，580ms）真实发生，形成 OV-0002=580ms；两段重叠互不相交，去重主线程占用合计 860ms。',
  },
  {
    testid: 'chain-step-4',
    time: '2360–2480ms',
    title: '后来的操作实际受到主线程等待影响',
    detail: 'OP-RELEASE-EVENT-02 的发布检查按钮点击在 LT-0002 执行期间被捕获，事件直到 2480ms 长任务结束才派发，输入等待 120ms、处理 24ms。',
  },
  {
    testid: 'chain-step-5',
    time: '事件处理复核',
    title: '对照各组内允许值判定超标',
    detail: '两个操作引用同一个 RW：交互就绪复核组允许 600ms、发布事件复核组允许 300ms；按去重重叠 860ms 复核，两次判定都超过组内允许值，阻塞依据成立。',
  },
  {
    testid: 'chain-step-6',
    time: '两次发布检查',
    title: '两份独立检查同时申请同一凭据',
    detail: 'REL-TTI-ACCEPT-01（赵刚）与 REL-RELEASE-ACCEPT-02（陈晓）是两次相互独立的发布检查，都希望把同一段资源—任务重叠用作阻塞验收。',
  },
  {
    testid: 'chain-step-7',
    time: '凭据结算',
    title: '一份凭据只能结算给一个操作',
    detail: '事件处理只能确认 CB-RW-TTI-QUERY-001 这一份可结算阻塞凭据：归属当前选定的采用路径；另一操作保留真实等待核对权，发布时不能重复领取完整阻塞；整页去重仍为 860ms。',
  },
]

function releaseName(releaseId: string): string {
  return trace.releaseChecks.find((check) => check.id === releaseId)?.name ?? ''
}

function formatTime(iso: string): string {
  return iso.replace('T', ' ').slice(0, 19)
}

function exportReport(): void {
  const report = buildAttributionReport(attributionState.value)
  const blob = new Blob([JSON.stringify(report, null, 2)], {
    type: 'application/json;charset=utf-8',
  })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `longtask-attribution-${trace.traceId}.json`
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

function resetAll(): void {
  resetAttributionState()
  evidenceFilter.value = ''
}
</script>

<style scoped>
.attr-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.attr-card {
  background: #fff;
  border: 1px solid var(--border, #d8dee6);
  border-radius: 12px;
  padding: 18px 20px;
}
.attr-card h3 {
  margin: 0 0 8px;
  font-size: 17px;
  color: #163e32;
}
.attr-card h4 {
  margin: 6px 0 4px;
  font-size: 15px;
}
.attr-subhead {
  margin: 18px 0 8px;
  font-size: 14px;
  color: #344e40;
}
.attr-hint {
  margin: 6px 0 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--muted, #64748b);
}
.attr-card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
}
.attr-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.attr-ok-text {
  color: #1b5e21;
}
.attr-bad-text,
.attr-warn-text {
  color: #9a4b00;
}

/* 采集区 */
.attr-kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 10px;
  margin: 14px 0;
}
.attr-kv {
  border: 1px solid var(--border, #d8dee6);
  border-radius: 8px;
  padding: 10px 12px;
  background: #f7faf7;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.attr-kv span {
  font-size: 12px;
  color: var(--muted, #64748b);
}
.attr-kv strong {
  font-size: 18px;
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
}
.attr-retest-row {
  display: flex;
  gap: 14px;
  align-items: center;
  flex-wrap: wrap;
  border-top: 1px dashed var(--border, #d8dee6);
  padding-top: 12px;
}
.attr-probe-btn {
  white-space: nowrap;
}
.attr-retest-result {
  flex: 1;
  min-width: 260px;
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
}

/* 元信息 */
.attr-meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 8px 18px;
  margin: 10px 0 0;
}
.attr-meta-grid > div {
  display: flex;
  gap: 8px;
  font-size: 13px;
  border-bottom: 1px dotted #e2e8e4;
  padding: 4px 0;
}
.attr-meta-grid dt {
  color: var(--muted, #64748b);
  flex: 0 0 72px;
}
.attr-meta-grid dd {
  margin: 0;
  font-weight: 600;
  word-break: break-all;
}

/* 时序图 */
.attr-diagram {
  margin-top: 14px;
  overflow-x: auto;
  padding-bottom: 6px;
}
.attr-diagram-grid {
  display: grid;
  grid-template-columns: 190px 1fr;
  gap: 10px;
  align-items: center;
  min-width: 720px;
  margin-bottom: 8px;
}
.attr-diagram-label {
  font-size: 12.5px;
  color: #344e40;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.attr-track {
  position: relative;
  height: 34px;
  background: #f0f4f1;
  border-radius: 6px;
}
.attr-axis-track {
  height: 22px;
  background: transparent;
  overflow: visible;
}
.attr-axis-tick {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  font-size: 10.5px;
  color: var(--muted, #64748b);
  font-family: ui-monospace, monospace;
}
.attr-axis-tick-end {
  transform: translateX(-100%);
}
.attr-axis-unit {
  position: absolute;
  right: 0;
  top: 0;
  font-size: 10.5px;
  color: var(--muted, #64748b);
}
.attr-bar {
  position: absolute;
  top: 5px;
  height: 24px;
  min-width: 46px;
  border-radius: 5px;
  display: flex;
  align-items: center;
  padding: 0 6px;
  font-size: 11px;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  cursor: default;
  box-shadow: 0 1px 2px rgb(16 24 42 / 18%);
}
.attr-bar span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.attr-bar-outlabel {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  font-weight: 700;
  color: #334155;
  white-space: nowrap;
  pointer-events: none;
  background: rgb(255 255 255 / 0.82);
  border-radius: 4px;
  padding: 1px 4px;
  z-index: 2;
}
.attr-bar-wait {
  background: linear-gradient(90deg, #3b82f6, #1f6feb);
}
.attr-bar-longtask {
  background: linear-gradient(90deg, #ef4444, #b91c1c);
}
.attr-bar-overlap {
  background: linear-gradient(90deg, #f59e0b, #d97706);
  outline: 2px solid #b45309;
  outline-offset: -1px;
}
.attr-bar-event {
  background: linear-gradient(90deg, #8b5cf6, #6d28d9);
}
.attr-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  font-size: 12.5px;
  color: #344e40;
}
.attr-legend li {
  display: flex;
  align-items: center;
  gap: 6px;
}
.attr-swatch {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  display: inline-block;
}
.attr-swatch-wait { background: #1f6feb; }
.attr-swatch-longtask { background: #b91c1c; }
.attr-swatch-overlap { background: #d97706; }
.attr-swatch-event { background: #6d28d9; }

/* 原请求归因 */
.attr-request-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: flex-start;
  flex-wrap: wrap;
  margin: 10px 0 14px;
}
.attr-request-head strong {
  display: block;
  font-family: ui-monospace, monospace;
  font-size: 13px;
  word-break: break-all;
}
.attr-filter-input {
  min-width: 240px;
  padding: 8px 10px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  font: inherit;
  font-size: 13px;
}
.attr-summary-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  margin-bottom: 14px;
}
.attr-mini-card {
  border: 1px solid var(--border, #d8dee6);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: #fff;
}
.attr-mini-card span {
  font-size: 12.5px;
  color: var(--muted, #64748b);
}
.attr-mini-card strong {
  font-size: 24px;
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
}
.attr-mini-card small {
  font-size: 11.5px;
  color: var(--muted, #64748b);
  line-height: 1.5;
}
.attr-mini-network {
  border-top: 3px solid #1f6feb;
}
.attr-mini-network strong {
  color: #1d4ed8;
}
.attr-mini-main {
  border-top: 3px solid #d97706;
}
.attr-mini-main strong {
  color: #b45309;
}
.attr-table-scroll {
  max-height: 420px;
  overflow-y: auto;
}
.attr-slice-table code {
  font-size: 12px;
}
.attr-basis-cell {
  min-width: 280px;
  color: #475569;
  line-height: 1.6;
}
.attr-type-tag {
  display: inline-block;
  padding: 2px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.attr-type-main {
  background: #fef3c7;
  color: #92400e;
}
.attr-type-network {
  background: #dbeafe;
  color: #1e40af;
}

/* 操作卡片 */
.attr-op-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
  gap: 14px;
  margin-top: 12px;
}
.attr-op-card {
  border: 1px solid var(--border, #d8dee6);
  border-radius: 12px;
  padding: 16px;
  background: #fcfdfc;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.attr-op-card[data-role='origin'] {
  border-top: 3px solid #1f6feb;
}
.attr-op-card[data-role='affected'] {
  border-top: 3px solid #7c3aed;
}
.attr-op-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: flex-start;
  flex-wrap: wrap;
}
.attr-op-head h4 {
  margin: 8px 0 0;
  font-size: 16px;
  color: #163e32;
}
.attr-op-head code {
  font-size: 11.5px;
  color: var(--muted, #64748b);
  font-weight: 400;
}
.attr-owner {
  font-size: 12px;
  color: var(--muted, #64748b);
  white-space: nowrap;
}
.attr-role-badge {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
}
.attr-role-origin {
  background: #dbeafe;
  color: #1e40af;
}
.attr-role-affected {
  background: #ede9fe;
  color: #5b21b6;
}
.attr-op-note {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: #475569;
}
.attr-kv-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.attr-kv-list > div {
  display: grid;
  grid-template-columns: 118px 1fr;
  gap: 8px;
  font-size: 12.5px;
  line-height: 1.6;
}
.attr-kv-list dt {
  color: var(--muted, #64748b);
}
.attr-kv-list dd {
  margin: 0;
  font-weight: 600;
  word-break: break-word;
}
.attr-wait-chip {
  display: inline-block;
  background: #e6ede7;
  color: #163e32;
  border-radius: 6px;
  padding: 1px 8px;
  font-family: ui-monospace, monospace;
  font-size: 12px;
}
.attr-verdict {
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  line-height: 1.6;
}
.attr-verdict strong {
  font-size: 13.5px;
}
.attr-verdict-bad {
  background: #fff4e5;
  border: 1px solid #f0c38a;
  color: #7c3f00;
}
.attr-verdict-ok {
  background: #ecfdf3;
  border: 1px solid #a6e3c0;
  color: #1b5e21;
}
.attr-claim {
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12.5px;
  line-height: 1.7;
  border: 1px solid var(--border, #d8dee6);
}
.attr-claim-credential-owner {
  background: #ecfdf3;
  border-color: #86d5a8;
}
.attr-claim-credential-owner strong {
  color: #1b5e21;
}
.attr-claim-verified-only {
  background: #f8fafc;
  border-style: dashed;
  border-color: #94a3b8;
}
.attr-claim-verified-only strong {
  color: #475569;
}
.attr-claim-unsettled {
  background: #fffbeb;
  border-color: #f3d28a;
}
.attr-claim-unsettled strong {
  color: #92400e;
}
.attr-release-status {
  align-self: flex-start;
  font-size: 11.5px;
  font-weight: 700;
  padding: 2px 9px;
  border-radius: 999px;
  background: #e2e8f0;
  color: #334155;
}
.attr-release-status.accepted-full-block {
  background: #c6f6d5;
  color: #1b5e21;
}
.attr-release-status.evidence-check-only {
  background: #e2e8f0;
  color: #475569;
}
.attr-release-status.waiting-settlement {
  background: #feebc8;
  color: #9a4b00;
}
.attr-op-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: auto;
}
.attr-review-time {
  font-size: 11.5px;
  color: var(--muted, #64748b);
}
.attr-release-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 12px;
  margin-top: 14px;
}
.attr-release-card {
  border: 1px solid var(--border, #d8dee6);
  border-radius: 10px;
  padding: 12px 14px;
  background: #f7faf7;
}
.attr-release-card h5 {
  margin: 0 0 6px;
  font-size: 14px;
  color: #163e32;
}
.attr-release-card p {
  margin: 4px 0;
  font-size: 12.5px;
  line-height: 1.6;
}
.attr-release-pill {
  display: inline-block;
  margin-top: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
  background: #e2e8f0;
  color: #334155;
}
.attr-release-pill.accepted-full-block {
  background: #c6f6d5;
  color: #1b5e21;
}
.attr-release-pill.evidence-check-only {
  background: #e2e8f0;
  color: #475569;
}
.attr-release-pill.waiting-settlement {
  background: #feebc8;
  color: #9a4b00;
}

/* 结算 */
.attr-settlement {
  border-color: #c9d8cf;
  box-shadow: 0 6px 24px rgb(22 62 50 / 6%);
}
.attr-choice-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
  gap: 12px;
  margin: 14px 0;
}
.attr-choice {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  text-align: left;
  border: 2px solid var(--border, #d8dee6);
  background: #fff;
  border-radius: 12px;
  padding: 14px;
  cursor: pointer;
  font: inherit;
  transition: border-color 0.15s, background 0.15s;
  min-height: 40px;
}
.attr-choice:hover {
  border-color: #708c70;
}
.attr-choice-selected {
  border-color: #175849;
  background: #f1f7f3;
  box-shadow: 0 0 0 3px rgb(23 88 73 / 12%);
}
.attr-choice-radio {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid #9eafa4;
  margin-top: 2px;
  position: relative;
}
.attr-choice-selected .attr-choice-radio {
  border-color: #175849;
}
.attr-choice-selected .attr-choice-radio::after {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: #175849;
}
.attr-choice-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
}
.attr-choice-body strong {
  font-size: 14.5px;
  color: #163e32;
}
.attr-choice-id {
  font-size: 12px;
  color: #475569;
  font-family: ui-monospace, monospace;
}
.attr-choice-policy {
  font-size: 12.5px;
  line-height: 1.7;
  color: #475569;
}
.attr-choice-current {
  flex-shrink: 0;
  align-self: center;
  background: #175849;
  color: #fff;
  font-size: 11.5px;
  font-weight: 700;
  padding: 3px 10px;
  border-radius: 999px;
  white-space: nowrap;
}
.attr-settle-actions {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}
.attr-banner {
  margin: 14px 0 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: #eef6f0;
  border: 1px solid #b9d6c4;
  color: #163e32;
  font-size: 13px;
  line-height: 1.8;
  font-weight: 600;
}

/* 整页聚合 */
.attr-page-stats .stat-value {
  font-size: 22px;
}
.attr-owner-value {
  font-size: 15px !important;
  line-height: 1.5;
  word-break: break-all;
}
.attr-dedup-card {
  border-top: 3px solid #175849;
}
.attr-dedup-chart {
  margin: 16px 0 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.attr-dedup-row {
  display: grid;
  grid-template-columns: 230px 1fr;
  gap: 12px;
  align-items: center;
}
.attr-dedup-label {
  font-size: 12.5px;
  color: #344e40;
}
.attr-dedup-track {
  background: #f0f4f1;
  border-radius: 6px;
  height: 30px;
  overflow: hidden;
}
.attr-dedup-bar {
  height: 30px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  color: #fff;
  font-size: 12.5px;
  font-weight: 700;
  font-family: ui-monospace, monospace;
  transition: width 0.25s ease;
  white-space: nowrap;
}
.attr-dedup-raw {
  background: linear-gradient(90deg, #d97706, #b45309);
}
.attr-dedup-dedup {
  background: linear-gradient(90deg, #2f9e6e, #175849);
}

/* 关系链 */
.attr-chain {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
}
.attr-chain li {
  display: grid;
  grid-template-columns: 130px 1fr;
  gap: 14px;
  padding: 10px 0;
  border-left: 2px solid #c9d8cf;
  margin-left: 8px;
  padding-left: 18px;
  position: relative;
}
.attr-chain li::before {
  content: '';
  position: absolute;
  left: -7px;
  top: 16px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #175849;
  border: 2px solid #fff;
  box-shadow: 0 0 0 2px #175849;
}
.attr-chain-time {
  font-family: ui-monospace, monospace;
  font-size: 12px;
  font-weight: 700;
  color: #175849;
  padding-top: 2px;
}
.attr-chain strong {
  font-size: 14px;
  color: #163e32;
}
.attr-chain p {
  margin: 4px 0 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: #475569;
}

/* 日志 */
.attr-log {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  max-height: 260px;
  overflow-y: auto;
  border: 1px solid var(--border, #d8dee6);
  border-radius: 10px;
}
.attr-log li {
  display: grid;
  grid-template-columns: 170px 1fr;
  gap: 10px;
  padding: 8px 12px;
  font-size: 12.5px;
  line-height: 1.6;
  border-bottom: 1px solid #eef2f0;
}
.attr-log li:last-child {
  border-bottom: 0;
}
.attr-log time {
  color: var(--muted, #64748b);
  font-family: ui-monospace, monospace;
}
.attr-log span {
  color: #334155;
}

@media (max-width: 720px) {
  .attr-diagram-grid {
    grid-template-columns: 140px 1fr;
    min-width: 640px;
  }
  .attr-op-grid,
  .attr-choice-grid {
    grid-template-columns: 1fr;
  }
  .attr-dedup-row {
    grid-template-columns: 1fr;
    gap: 6px;
  }
  .attr-chain li {
    grid-template-columns: 1fr;
    gap: 4px;
  }
  .attr-log li {
    grid-template-columns: 1fr;
    gap: 2px;
  }
}
</style>

export interface WorkerJob<T> {
  id: string
  dependencies?: string[]
  run: (signal: AbortSignal, progress: (value: number) => void) => Promise<T>
}
export interface WorkerEvent<T> {
  state: 'queued' | 'running' | 'completed' | 'failed' | 'retrying' | 'cancelled'
  attempt: number
  progress: number
  startedAt?: number
  durationMs?: number
  value?: T
  error?: string
}

export const bounded = (n: number | undefined, fallback: number, min: number, max: number) =>
  Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n!))) : fallback

/** Single-owner scheduler: workers never mutate shared results; late attempts cannot publish. */
export async function runWorkerPool<T>(jobs: WorkerJob<T>[], options: {
  concurrency: number
  timeoutMs: number
  maxRetries: number
  signal?: AbortSignal
  onEvent: (id: string, event: WorkerEvent<T>) => void
}): Promise<Map<string, WorkerEvent<T>>> {
  const ids = new Set(jobs.map((j) => j.id))
  if (ids.size !== jobs.length || jobs.some((j) => j.dependencies?.some((d) => !ids.has(d) || d === j.id))) {
    throw new Error('Worker 依赖或标识无效')
  }
  const results = new Map<string, WorkerEvent<T>>()
  const pending = [...jobs]
  const active = new Map<string, Promise<void>>()
  const publish = (id: string, event: WorkerEvent<T>) => { options.onEvent(id, { ...event }) }
  jobs.forEach((j) => publish(j.id, { state: 'queued', attempt: 0, progress: 0 }))
  const execute = async (job: WorkerJob<T>) => {
    const startedAt = Date.now()
    for (let attempt = 1; attempt <= bounded(options.maxRetries, 1, 0, 3) + 1; attempt++) {
      const controller = new AbortController()
      let live = true
      let timer: ReturnType<typeof setTimeout> | undefined
      let abort!: () => void
      const base = { attempt, startedAt, progress: 0 }
      publish(job.id, { ...base, state: 'running' })
      try {
        const interrupted = new Promise<never>((_, reject) => {
          abort = () => { controller.abort(); reject(new Error('任务已取消')) }
          options.signal?.addEventListener('abort', abort, { once: true })
          timer = setTimeout(() => { controller.abort(); reject(new Error('Worker 执行超时')) }, bounded(options.timeoutMs, 45000, 10, 300000))
          if (options.signal?.aborted) abort()
        })
        const value = await Promise.race([interrupted, Promise.resolve().then(() => {
          if (controller.signal.aborted) throw new Error('任务已取消')
          return job.run(controller.signal, (progress) => {
            if (live && !controller.signal.aborted) publish(job.id, { ...base, state: 'running', progress: bounded(progress, 0, 0, 99) })
          })
        })])
        const event: WorkerEvent<T> = { ...base, state: 'completed', progress: 100, value, durationMs: Date.now() - startedAt }
        results.set(job.id, event)
        publish(job.id, event)
        return
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e)
        const terminal = options.signal?.aborted || attempt > bounded(options.maxRetries, 1, 0, 3)
        const event: WorkerEvent<T> = { ...base, state: options.signal?.aborted ? 'cancelled' : terminal ? 'failed' : 'retrying', error, durationMs: Date.now() - startedAt }
        publish(job.id, event)
        if (terminal) { results.set(job.id, event); return }
      } finally {
        live = false
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', abort)
      }
    }
  }
  while (pending.length || active.size) {
    for (let i = 0; i < pending.length && active.size < bounded(options.concurrency, 3, 1, 8);) {
      const job = pending[i]
      const deps = job.dependencies ?? []
      if (!options.signal?.aborted && deps.some((d) => !results.has(d))) { i++; continue }
      pending.splice(i, 1)
      if (options.signal?.aborted || deps.some((d) => results.get(d)?.state !== 'completed')) {
        const event: WorkerEvent<T> = { state: options.signal?.aborted ? 'cancelled' : 'failed', attempt: 0, progress: 0, error: '已取消或前置依赖失败' }
        results.set(job.id, event); publish(job.id, event)
      } else {
        active.set(job.id, execute(job).finally(() => { active.delete(job.id) }))
      }
    }
    if (active.size) await Promise.race(active.values())
    else if (pending.length) {
      for (const job of pending.splice(0)) {
        const event: WorkerEvent<T> = { state: 'failed', attempt: 0, progress: 0, error: '循环依赖，无法调度' }
        results.set(job.id, event); publish(job.id, event)
      }
    }
  }
  return results
}

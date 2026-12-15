import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import ts from 'typescript'
const source = readFileSync(new URL('../src/utils/workerPool.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } })
const { runWorkerPool } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const base = { concurrency: 2, timeoutMs: 1000, maxRetries: 0, onEvent() {} }
let active = 0, peak = 0
const results = await runWorkerPool(Array.from({ length: 7 }, (_, i) => ({ id: String(i), run: async () => { active++; peak = Math.max(peak, active); await sleep(5); active--; return i } })), base)
assert.equal(peak, 2)
assert.equal(results.size, 7)
assert.ok([...results.values()].every((r) => r.state === 'completed'))
console.log('PASS bounded concurrency and aggregation')
let attempts = 0
const events = []
const retry = await runWorkerPool([{ id: 'a', run: async () => { if (++attempts === 1) throw Error('transient'); return 'ok' } }], { ...base, maxRetries: 1, onEvent: (_, e) => events.push(e.state) })
assert.equal(retry.get('a').value, 'ok')
assert.deepEqual(events, ['queued', 'running', 'retrying', 'running', 'completed'])
console.log('PASS retry lifecycle')
const late = []
const timeout = await runWorkerPool([{ id: 'slow', run: async (_, progress) => { await sleep(60); progress(80); return 'late' } }, { id: 'ok', run: async () => 'good' }], { ...base, timeoutMs: 10, onEvent: (id, e) => late.push([id, e.state]) })
assert.equal(timeout.get('slow').state, 'failed')
assert.equal(timeout.get('ok').value, 'good')
const count = late.length
await sleep(80)
assert.equal(late.length, count)
console.log('PASS timeout, partial failure and late publication isolation')
const dependency = await runWorkerPool([{ id: 'a', run: async () => { throw Error('fail') } }, { id: 'b', dependencies: ['a'], run: async () => assert.fail('must not run') }], base)
assert.equal(dependency.get('b').attempt, 0)
const cycle = await runWorkerPool([{ id: 'a', dependencies: ['b'], run: async () => 1 }, { id: 'b', dependencies: ['a'], run: async () => 2 }], base)
assert.ok([...cycle.values()].every((r) => r.state === 'failed'))
console.log('PASS dependency failures and cycles')
const controller = new AbortController()
controller.abort()
let ran = false
const cancelled = await runWorkerPool([{ id: 'a', run: async () => { ran = true } }], { ...base, signal: controller.signal })
assert.equal(ran, false)
assert.equal(cancelled.get('a').state, 'cancelled')
console.log('PASS cancellation')

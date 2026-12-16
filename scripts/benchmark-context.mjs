import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import ts from 'typescript'

// Run before committing, or set BASELINE_REF to the pre-optimization commit.
const path = 'src/utils/contextManager.ts'
const baselineRef = process.env.BASELINE_REF || 'HEAD'
async function load(source) {
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext } })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}
const old = await load(execFileSync('git', ['show', `${baselineRef}:${path}`], { encoding: 'utf8' }))
const next = await load(readFileSync(path, 'utf8'))
let checks = 0
function equal(actual, expected) { assert.deepEqual(actual, expected); checks++ }
let seed = 42
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
const chars = ['a', '中', '\n', '\r', '😀', '\u4dff', '\u4e00', '\u9fff', '\ua000', '\ud800', '\u0000']
for (let i = 0; i < 1000; i++) {
  const text = Array.from({ length: random() % 600 }, () => chars[random() % chars.length]).join('')
  equal(next.estimateTokens(text), old.estimateTokens(text))
  equal(next.estimateTokens(text), old.estimateTokens(text))
}
for (const text of ['', 'a', '中文', 'x'.repeat(2_000_000), '中'.repeat(2_000_001)]) {
  equal(next.estimateTokens(text), old.estimateTokens(text))
}
// Exercise entry eviction and character-budget eviction, then revisit old values.
for (let i = 0; i < 600; i++) {
  const text = `${i}:` + '中文abc'.repeat(1800)
  equal(next.estimateTokens(text), old.estimateTokens(text))
}
equal(next.estimateTokens('中文'), old.estimateTokens('中文'))
const messages = Array.from({ length: 80 }, (_, i) => ({
  role: i % 2 ? 'assistant' : 'user',
  content: `${i}:` + 'const value = 42; // 中文工具输出\n'.repeat(400),
}))
const system = '你是 StarArk 编码助手。'.repeat(100)
for (const limit of [100, 5000, 128000, 1000000]) {
  equal(next.autoCompactLoopMessages(system, messages, limit), old.autoCompactLoopMessages(system, messages, limit))
}
const params = {
  thread: { messages: messages.map((m, i) => ({ ...m, id: String(i), traces: [{ label: '读取文件', detail: m.content }] })) },
  settings: { routes: { coding: { model: 'gpt-4o' } } }, skills: [], inputDraft: '', mentionedFiles: [],
}
for (let i = 0; i < 20; i++) {
  params.inputDraft += '输入中'
  if (i === 10) params.thread.messages[0].content += '内容已更新'
  equal(next.computeThreadContextStats(params), old.computeThreadContextStats(params))
}
console.log(`Correctness: ${checks} comparisons passed (Unicode, eviction, oversized inputs, compaction, mutable content).`)
let sink = 0
function measure(fn, iterations) {
  for (let i = 0; i < 20; i++) sink += fn(i)
  const samples = []
  for (let round = 0; round < 7; round++) {
    const start = performance.now()
    for (let i = 0; i < iterations; i++) sink += fn(i)
    samples.push((performance.now() - start) / iterations)
  }
  return samples.sort((a, b) => a - b)[3]
}
function bench(name, before, after, iterations) {
  const a = measure(before, iterations)
  const b = measure(after, iterations)
  console.log(`${name}: before=${a.toFixed(4)} ms/op after=${b.toFixed(4)} ms/op speedup=${(a / b).toFixed(2)}x`)
}
console.log(`Node ${process.version}; baseline=${baselineRef}; median of 7 batches; 80 messages, ${messages.reduce((n, m) => n + m.content.length, 0)} UTF-16 units`)
bench('Agent repeated prompt estimation', () => old.estimatePromptTokens(system, messages), () => next.estimatePromptTokens(system, messages), 150)
bench('UI context stats + changing draft', (i) => {
  params.inputDraft = `draft ${i}`
  return old.computeThreadContextStats(params).totalTokens
}, (i) => {
  params.inputDraft = `draft ${i}`
  return next.computeThreadContextStats(params).totalTokens
}, 100)
// Deliberate cache misses: report overhead instead of hiding the cold path.
const cold = Array.from({ length: 600 }, (_, i) => `${i}:` + '中文abc'.repeat(400))
bench('Cold / eviction pressure', (i) => old.estimateTokens(cold[i % cold.length]), (i) => next.estimateTokens(cold[i % cold.length]), 600)
assert.ok(sink > 0)

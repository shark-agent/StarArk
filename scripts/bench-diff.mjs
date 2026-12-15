import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import ts from 'typescript'

async function load(file) {
  const source = fs.readFileSync(file, 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)
}
const current = await load('src/utils/diff.ts')
const beforePath = process.env.DIFF_BASELINE || path.join(os.tmpdir(), 'starark-diff-before.ts')
const before = await load(beforePath)
const cases = [
  ['rewrite-200', Array.from({ length: 200 }, (_, i) => `old ${i}`).join('\n'), Array.from({ length: 200 }, (_, i) => `new ${i}`).join('\n')],
  ['replace-20000-with-one', Array.from({ length: 20000 }, (_, i) => `old ${i}`).join('\n'), 'replacement'],
  ['delete-20000', Array.from({ length: 20000 }, (_, i) => `old ${i}`).join('\n'), ''],
  ['sparse-200', Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n'), Array.from({ length: 200 }, (_, i) => i % 50 === 0 ? `edit ${i}` : `line ${i}`).join('\n')],
]
// Both public diff representations, the same sequence used to prepare workspace + review data.
function pipeline(api, a, b) {
  return [api.computeLineDiff(a, b), api.computeAnnotatedFileLines(a, b)]
}
let seed = 424242
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
const boundaries = ['', '\n', 'a\r\nb\r\n', 'a\nb\n', 'same', 'x\nx\ny', 'y\nx\nx']
for (const a of boundaries) for (const b of boundaries) assert.deepEqual(pipeline(current, a, b), pipeline(before, a, b))
for (let i = 0; i < 1500; i++) {
  const text = () => Array.from({ length: Math.floor(random() * 30) }, () => String(Math.floor(random() * 9))).join(random() < 0.5 ? '\r\n' : '\n')
  const a = text(), b = text()
  assert.deepEqual(pipeline(current, a, b), pipeline(before, a, b))
}
for (const [, a, b] of cases) assert.deepEqual(pipeline(current, a, b), pipeline(before, a, b))
console.log(JSON.stringify({ environment: { node: process.version, platform: process.platform, cpu: os.cpus()[0].model }, correctness: '1553 exact-output comparisons passed', samples: 101, batch: 5 }))
function measure(api, a, b) {
  const times = []
  for (let i = 0; i < 30; i++) pipeline(api, a, b)
  const cpuStart = process.cpuUsage()
  for (let i = 0; i < 101; i++) {
    const start = performance.now()
    for (let j = 0; j < 5; j++) pipeline(api, a, b)
    times.push((performance.now() - start) / 5)
  }
  const cpu = process.cpuUsage(cpuStart)
  times.sort((a, b) => a - b)
  const mean = times.reduce((a, b) => a + b, 0) / times.length
  return { p50: times[50], p95: times[95], p99: times[99], mean, opsPerSecond: 1000 / mean, cpuMs: (cpu.user + cpu.system) / 1000 }
}
for (const [name, a, b] of cases) {
  const baseline = measure(before, a, b)
  const optimized = measure(current, a, b)
  console.log(JSON.stringify({ name, bytes: Buffer.byteLength(a) + Buffer.byteLength(b), baseline, optimized, speedup: baseline.mean / optimized.mean, rssMiB: process.memoryUsage().rss / 2 ** 20 }))
}

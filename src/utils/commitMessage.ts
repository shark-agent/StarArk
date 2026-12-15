import type { WorkbenchSettings } from '../types/agent'
import { inspectRepoGit, providerKind } from './desktopApi'
import { callProviderChatWithRetry } from './providerErrors'

export async function generateCommitMessageAi(
  repoPath: string,
  fileNames: string[],
  settings?: WorkbenchSettings,
): Promise<{ ok: boolean; message: string; note?: string }> {
  const shortFiles = fileNames.slice(0, 3).map((f) => f.split('/').pop() || f)
  const fallback =
    shortFiles.length > 0
      ? `chore: update ${shortFiles.join(', ')}${fileNames.length > 3 ? ` 等 ${fileNames.length} 个文件` : ''}`
      : 'chore: update workspace changes'

  if (!settings) return { ok: true, message: fallback, note: '已按改动文件生成默认提交说明' }

  const route = settings.routes.fast.model ? settings.routes.fast : settings.routes.coding
  const prov = settings.providers.find((p) => p.id === route.providerId && p.enabled)
  if (!prov || !route.model || (!prov.isLocal && !prov.apiKey.trim())) {
    return { ok: true, message: fallback, note: '未配置模型供应商，已按改动文件生成建议说明' }
  }

  try {
    const diffRes = await inspectRepoGit(repoPath, 'diff')
    const diffSnippet = (diffRes.output || '').slice(0, 4500)
    const prompt = [
      '请根据以下 Git 变更文件与 Diff，生成**一行**简洁规范的 Conventional Commit 提交信息（例如 feat: ... / fix: ... / refactor: ... / chore: ...），不超过 60 字，不要输出引号、反引号或多余解释。',
      fileNames.length > 0 ? `变更文件: ${fileNames.slice(0, 15).join(', ')}` : '',
      diffSnippet ? `Diff 摘要:\n${diffSnippet}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')

    const kind = providerKind(prov.id, prov.baseUrl, prov.kind)
    const res = await callProviderChatWithRetry({
      kind,
      baseUrl: prov.baseUrl,
      apiKey: prov.apiKey,
      model: route.model,
      strength: 'low',
      systemPrompt: '你是资深代码库提交助手，只输出一行精炼的 Commit Message。',
      messages: [{ role: 'user', content: prompt }],
    })
    if (res.ok && res.content.trim()) {
      const oneLine = res.content.trim().split(/\r?\n/)[0].replace(/^[`"'•\-*]+|[`"']+$/g, '').trim()
      if (oneLine) return { ok: true, message: oneLine }
    }
    return { ok: true, message: fallback, note: res.message || 'AI 生成失败，已回退默认说明' }
  } catch {
    return { ok: true, message: fallback, note: '已回退默认提交说明' }
  }
}

import type { ImageAttachment, Skill } from '../types/agent'

export type IntentMode = 'qa' | 'readonly' | 'coding'

const CODING_ACTION_RE =
  /(修复|修改|改动|改一下|重构|实现|新增|添加|补充|创建|新建|删除|移除|优化|升级|配置|初始化|部署|运行|执行|测试|推送|提交|建仓|写一个|帮我写|交换|调换|调整|移动|挪到|替换|隐藏|显示|去掉|删掉|改名|重命名|对齐|排版|美化|fix|refactor|implement|add|create|remove|delete|update|edit|patch|build|test|run|push|commit|deploy|swap|reorder|move|hide|show|rename|adjust|align|bug|报错|异常|报错了|失败|崩溃)/i

const REPO_CONTEXT_RE =
  /(这个项目|当前项目|当前仓库|代码里|文件里|源码|目录|分支|git|哪里|在哪|怎么实现|如何工作|架构|依赖|package\.json|src\/|左侧栏|侧边栏|导航栏|顶部栏|标题栏|底部|菜单|弹窗|对话框|按钮|图标|页面|组件|面板|界面|视图|how does|where is|sidebar|navbar|header|footer|modal|dialog|button|component|panel|view)/i

const FILE_EXT_RE = /[\w./-]+\.(ts|tsx|js|jsx|py|rs|go|css|html|json|md|sql|sh|ps1|yaml|yml)\b/i

const WEB_ACTION_RE =
  /(打开.*(网页|网站|页面|链接|浏览器|bing|google|baidu|duckduckgo|github|localhost)|访问.*(网页|网站|http|localhost)|浏览.*(网页|网站)|点击.*(结果|链接|按钮)|滚动.*(寻找|查找|点击|页面|浏览)|点击进去|搜一下|搜索一下|查一下|帮我搜|帮我搜索|去.*搜|https?:\/\/|localhost:\d+|browser_inspect|browser_interact|web_search|fetch_url)/i

/**
 * 三档意图前置分流：
 * - qa: 纯概念/通用问答（跳过文件扫描与先对齐，极速直出）
 * - readonly: 代码库只读咨询 / 网页检索与受控浏览器查看（允许读文件/搜索/浏览器，禁止写入修改）
 * - coding: 工程执行模式（完整 Agent 闭环）
 */
export function classifyUserIntent(
  text: string,
  mentionedFiles: string[],
  images?: ImageAttachment[],
  skill?: Skill,
  forceMode?: IntentMode,
): IntentMode {
  if (forceMode) return forceMode
  if (skill || (images && images.length > 0)) return 'coding'
  const clean = text.trim()
  if (!clean) return 'qa'

  if (CODING_ACTION_RE.test(clean)) return 'coding'
  if (mentionedFiles.length > 0 || REPO_CONTEXT_RE.test(clean) || FILE_EXT_RE.test(clean) || WEB_ACTION_RE.test(clean)) {
    return 'readonly'
  }
  return 'qa'
}

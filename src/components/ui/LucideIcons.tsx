import type { CSSProperties, HTMLAttributes } from 'react'

export interface IconProps extends HTMLAttributes<HTMLElement> {
  size?: number | string
  strokeWidth?: number | string
  fill?: string
  className?: string
  style?: CSSProperties
}

function makeRemixIcon(riName: string) {
  function RemixIcon({ size = 16, strokeWidth: _sw, fill: _f, className = '', style, ...rest }: IconProps) {
    const px = typeof size === 'number' ? `${size}px` : size
    return (
      <i
        aria-hidden="true"
        className={`ri-${riName} inline-flex items-center justify-center leading-none select-none ${className}`}
        style={{ fontSize: px, width: px, height: px, ...style }}
        {...rest}
      />
    )
  }
  RemixIcon.displayName = `RemixIcon(${riName})`
  return RemixIcon
}

export type LucideIcon = ReturnType<typeof makeRemixIcon>

export const AlertCircle = makeRemixIcon('error-warning-fill')
export const AlertTriangle = makeRemixIcon('alert-fill')
export const Archive = makeRemixIcon('archive-line')
export const ArchiveRestore = makeRemixIcon('inbox-unarchive-line')
export const ArrowDown = makeRemixIcon('arrow-down-line')
export const ArrowDownToLine = makeRemixIcon('download-2-line')
export const ArrowLeft = makeRemixIcon('arrow-left-line')
export const ArrowRight = makeRemixIcon('arrow-right-line')
export const ArrowUp = makeRemixIcon('arrow-up-line')
export const ArrowUpFromLine = makeRemixIcon('upload-2-line')
export const AtSign = makeRemixIcon('at-line')
export const Bell = makeRemixIcon('notification-3-line')
export const Bug = makeRemixIcon('bug-fill')
export const Check = makeRemixIcon('check-line')
export const CheckCircle2 = makeRemixIcon('checkbox-circle-fill')
export const ChevronDown = makeRemixIcon('arrow-down-s-line')
export const ChevronRight = makeRemixIcon('arrow-right-s-line')
export const ChevronUp = makeRemixIcon('arrow-up-s-line')
export const ChevronsDownUp = makeRemixIcon('contract-up-down-line')
export const ChevronsUpDown = makeRemixIcon('expand-up-down-line')
export const Code2 = makeRemixIcon('code-s-slash-line')
export const Coins = makeRemixIcon('coin-fill')
export const Command = makeRemixIcon('command-line')
export const Compass = makeRemixIcon('compass-3-line')
export const Copy = makeRemixIcon('file-copy-line')
export const Cpu = makeRemixIcon('cpu-line')
export const Crosshair = makeRemixIcon('crosshair-2-line')
export const Download = makeRemixIcon('download-line')
export const ExternalLink = makeRemixIcon('external-link-line')
export const Eye = makeRemixIcon('eye-line')
export const EyeOff = makeRemixIcon('eye-off-line')
export const FileCheck2 = makeRemixIcon('file-check-fill')
export const FileCode2 = makeRemixIcon('file-code-line')
export const FileDiff = makeRemixIcon('file-edit-line')
export const FileJson = makeRemixIcon('braces-line')
export const FlaskConical = makeRemixIcon('flask-line')
export const Folder = makeRemixIcon('folder-3-fill')
export const FolderGit2 = makeRemixIcon('folder-settings-line')
export const FolderOpen = makeRemixIcon('folder-open-fill')
export const FolderPlus = makeRemixIcon('folder-add-line')
export const FolderTree = makeRemixIcon('node-tree')
export const Gauge = makeRemixIcon('speed-up-line')
export const GitBranch = makeRemixIcon('git-branch-line')
export const GitCommitHorizontal = makeRemixIcon('git-commit-line')
export const GitFork = makeRemixIcon('git-fork-line')
export const GitMerge = makeRemixIcon('git-merge-line')
export const GitPullRequest = makeRemixIcon('git-pull-request-fill')
export const Globe = makeRemixIcon('global-line')
export const History = makeRemixIcon('history-line')
export const ImagePlus = makeRemixIcon('image-add-line')
export const Info = makeRemixIcon('information-line')
export const KeyRound = makeRemixIcon('key-2-line')
export const Keyboard = makeRemixIcon('keyboard-box-line')
export const Laptop = makeRemixIcon('macbook-line')
export const Layers = makeRemixIcon('stack-line')
export const LayoutDashboard = makeRemixIcon('layout-grid-line')
export const List = makeRemixIcon('list-check')
export const Loader2 = makeRemixIcon('loader-4-line')
export const Menu = makeRemixIcon('menu-line')
export const MessageSquare = makeRemixIcon('chat-3-line')
export const MessageSquarePlus = makeRemixIcon('chat-new-line')
export const MessageSquareQuote = makeRemixIcon('chat-quote-line')
export const Mic = makeRemixIcon('mic-line')
export const Minus = makeRemixIcon('subtract-line')
export const Monitor = makeRemixIcon('computer-line')
export const MoreHorizontal = makeRemixIcon('more-line')
export const MousePointer2 = makeRemixIcon('cursor-fill')
export const Package = makeRemixIcon('box-3-line')
export const PanelLeft = makeRemixIcon('side-bar-line')
export const PanelLeftClose = makeRemixIcon('menu-fold-line')
export const PanelLeftOpen = makeRemixIcon('menu-unfold-line')
export const PanelRightOpen = makeRemixIcon('layout-right-2-line')
export const Pencil = makeRemixIcon('edit-line')
export const Pin = makeRemixIcon('pushpin-2-fill')
export const PinOff = makeRemixIcon('unpin-line')
export const Play = makeRemixIcon('play-fill')
export const PlayCircle = makeRemixIcon('play-circle-fill')
export const Plus = makeRemixIcon('add-line')
export const Power = makeRemixIcon('shut-down-line')
export const Quote = makeRemixIcon('double-quotes-l')
export const RefreshCw = makeRemixIcon('refresh-line')
export const Replace = makeRemixIcon('find-replace-line')
export const Rocket = makeRemixIcon('rocket-2-fill')
export const RotateCcw = makeRemixIcon('arrow-go-back-line')
export const Save = makeRemixIcon('save-3-line')
export const Scissors = makeRemixIcon('scissors-line')
export const Search = makeRemixIcon('search-line')
export const SendHorizontal = makeRemixIcon('send-plane-2-fill')
export const Settings = makeRemixIcon('settings-3-line')
export const Settings2 = makeRemixIcon('equalizer-line')
export const Share2 = makeRemixIcon('share-forward-line')
export const Shield = makeRemixIcon('shield-line')
export const ShieldAlert = makeRemixIcon('shield-keyhole-fill')
export const ShieldCheck = makeRemixIcon('shield-check-fill')
export const Slash = makeRemixIcon('slash-commands-2')
export const Smartphone = makeRemixIcon('smartphone-line')
export const Sparkles = makeRemixIcon('sparkling-2-fill')
export const Square = makeRemixIcon('stop-fill')
export const Swords = makeRemixIcon('sword-line')
export const Terminal = makeRemixIcon('terminal-box-line')
export const Trash2 = makeRemixIcon('delete-bin-6-line')
export const Undo2 = makeRemixIcon('reply-line')
export const Users = makeRemixIcon('group-line')
export const Wand2 = makeRemixIcon('magic-fill')
export const X = makeRemixIcon('close-line')
export const Zap = makeRemixIcon('flashlight-fill')

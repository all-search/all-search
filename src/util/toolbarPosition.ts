/**
 * 划词工具栏放在哪。
 *
 * 默认贴着选区上方。但那一块底下常常是可点的东西：YouTube 的视频标题紧挨着播放器，选一下标题，
 * 工具栏正好盖住播放 / 暂停按钮；搜索结果里选中一条的摘要，盖住的是上一条的封面和标题。
 * 在被盖住的位置按下鼠标，点到的是工具栏 —— 会打开别的站点或搜索弹窗。
 *
 * 所以逐个候选位置看「底下压着几个可点击的点」，取第一个没压到的：
 * 选区上方 → 选区下方 → 选区同一行的右侧 → 左侧。都压到了就用压得最少的那个。
 *
 * 这里只做几何和取舍；怎么判断「底下是什么」由调用方通过 countBlocked 传进来
 * （现成的实现是下面的 countBlockedPoints）。
 */
import { getAsRoot } from './dom'

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/** 选区上方的间距（沿用原来的 20px） */
export const GAP_ABOVE = 20
/** 其它位置的间距 */
export const GAP = 6
/** 工具栏离视口边缘至少留的距离 */
const VIEWPORT_MARGIN = 4

export type ToolbarSide = 'above' | 'below' | 'right' | 'left'

export interface Placement {
  side: ToolbarSide
  /** 工具栏在视口里的位置 */
  rect: Rect
}

interface Candidate extends Placement {
  /** 完整放得进视口；放不下的位置不参与取舍 */
  fits: boolean
}

export function placeToolbar (
  selection: Rect,
  size: { width: number; height: number },
  viewport: { width: number; height: number },
  countBlocked: (rect: Rect) => number = () => 0
): Placement {
  const clamp = (value: number, min: number, max: number): number =>
    Math.min(Math.max(value, min), Math.max(min, max))
  const withSize = (left: number, top: number): Rect => ({ left, top, width: size.width, height: size.height })

  const centerX = selection.left + selection.width / 2
  const selectionBottom = selection.top + selection.height
  const selectionRight = selection.left + selection.width
  /** 和选区同一行时，工具栏的垂直位置：与选区垂直居中，不出视口 */
  const rowTop = clamp(
    selection.top + selection.height / 2 - size.height / 2,
    VIEWPORT_MARGIN,
    viewport.height - size.height - VIEWPORT_MARGIN
  )

  const candidates: Candidate[] = [
    {
      side: 'above',
      rect: withSize(
        clamp(centerX - size.width / 2, VIEWPORT_MARGIN, viewport.width - size.width - VIEWPORT_MARGIN),
        selection.top - GAP_ABOVE - size.height
      ),
      fits: selection.top - GAP_ABOVE - size.height >= 0
    },
    {
      side: 'below',
      rect: withSize(
        clamp(centerX - size.width / 2, VIEWPORT_MARGIN, viewport.width - size.width - VIEWPORT_MARGIN),
        selectionBottom + GAP
      ),
      fits: selectionBottom + GAP + size.height <= viewport.height
    },
    {
      side: 'right',
      rect: withSize(selectionRight + GAP, rowTop),
      fits: selectionRight + GAP + size.width <= viewport.width
    },
    {
      side: 'left',
      rect: withSize(selection.left - GAP - size.width, rowTop),
      fits: selection.left - GAP - size.width >= VIEWPORT_MARGIN
    }
  ]

  const usable = candidates.filter(candidate => candidate.fits)
  if (!usable.length) {
    // 视口里哪儿都放不下（窗口特别小）：维持原来的做法，放在选区上方正中，能露多少露多少
    return { side: 'above', rect: withSize(centerX - size.width / 2, selection.top - GAP_ABOVE - size.height) }
  }

  let best: Candidate = usable[0]
  let bestBlocked = Infinity
  for (const candidate of usable) {
    const blocked = countBlocked(candidate.rect)
    if (blocked === 0) {
      return { side: candidate.side, rect: candidate.rect }
    }
    if (blocked < bestBlocked) {
      best = candidate
      bestBlocked = blocked
    }
  }
  return { side: best.side, rect: best.rect }
}

/** 候选位置里看哪几个点：四角往里收一点 + 正中 */
const PROBE_POINTS: Array<[number, number]> = [[0.12, 0.2], [0.88, 0.2], [0.5, 0.5], [0.12, 0.8], [0.88, 0.8]]

/** 压在这些东西上面就等于挡住了别人的点击 */
const CLICKABLE = [
  'a[href]', 'button', 'input', 'textarea', 'select', 'label', 'summary',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="slider"]',
  '[role="checkbox"]', '[role="radio"]', '[role="textbox"]',
  '[contenteditable]:not([contenteditable="false"])', '[onclick]'
].join(', ')

/** 视频、嵌入页：整块都是用来点的（点一下画面是播放 / 暂停），不能压 */
const MEDIA = 'video, audio, iframe'

/**
 * 这个位置底下压着几个可点击的点（0 = 没挡住任何东西）。
 *
 * 最上面那个元素才是点到时会接住鼠标的；cursor: pointer 给没语义标签的可点元素兜底（它会被继承）。
 * 影子树里的东西对外只看得到宿主元素：落在菜单条上也算挡住 —— 工具栏的层级比菜单条低，放过去会被盖住。
 * 工具栏自己上次停留的位置不算：探测发生在它已经按旧位置显示出来之后，重新划词时那里正好压着新的候选位置。
 * 拿不到 elementsFromPoint（老浏览器、jsdom）时一律算没挡住，位置就是「选区上方」。
 */
export function countBlockedPoints (rect: Rect): number {
  if (typeof document === 'undefined' || typeof document.elementsFromPoint !== 'function') {
    return 0
  }
  const root = getAsRoot()
  let blocked = 0
  for (const [fx, fy] of PROBE_POINTS) {
    const x = rect.left + rect.width * fx
    const y = rect.top + rect.height * fy
    const stack = document.elementsFromPoint(x, y)
    if (stack.includes(root as Element)) {
      if (!isOwnToolbar(root, x, y)) {
        blocked += 1
      }
      continue
    }
    const top = stack[0]
    if (!top) {
      continue
    }
    if (
      stack.some(el => el.matches(MEDIA)) ||
      top.closest(CLICKABLE) ||
      window.getComputedStyle(top).cursor === 'pointer'
    ) {
      blocked += 1
    }
  }
  return blocked
}

/** 这个点上是不是划词工具栏自己：影子树里那个点上什么都没有时 elementFromPoint 返回的是宿主，不算 */
function isOwnToolbar (root: HTMLElement | null, x: number, y: number): boolean {
  const shadow = root && root.shadowRoot
  if (!shadow || typeof shadow.elementFromPoint !== 'function') {
    return false
  }
  const toolbar = shadow.querySelector('.bar-container')
  if (!toolbar) {
    return false
  }
  const hit = shadow.elementFromPoint(x, y)
  return hit !== null && (hit === toolbar || toolbar.contains(hit))
}

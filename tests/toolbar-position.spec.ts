import { describe, it, expect, vi, afterEach } from 'vitest'
import { placeToolbar, countBlockedPoints, GAP, GAP_ABOVE, type Rect } from '@src/util/toolbarPosition'

const size = { width: 82, height: 30 }
const viewport = { width: 1024, height: 768 }
/** 选区：从 (100, 300) 起，60×20 */
const selection = { left: 100, top: 300, width: 60, height: 20 }
/** 上方：(89, 250)；下方：(89, 326)；同一行右侧：(166, 295)；同一行左侧：(12, 295) */
const inside = (rect: Rect, x: number, y: number): boolean =>
  x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height

describe('placeToolbar', () => {
  it('底下什么都没有：贴着选区上方，和选区水平居中（和以前一样）', () => {
    expect(placeToolbar(selection, size, viewport)).toEqual({
      side: 'above',
      rect: { left: 100 + 30 - 41, top: 300 - GAP_ABOVE - 30, ...size }
    })
  })

  it('上方压着可点击的：换到选区下方', () => {
    const placement = placeToolbar(selection, size, viewport, rect => (inside(rect, 130, 265) ? 2 : 0))
    expect(placement).toEqual({ side: 'below', rect: { left: 89, top: 320 + GAP, ...size } })
  })

  it('上下都压着：放到选区同一行的右侧，与选区垂直居中', () => {
    const placement = placeToolbar(selection, size, viewport, rect =>
      (inside(rect, 130, 265) || inside(rect, 130, 340) ? 2 : 0))
    expect(placement).toEqual({ side: 'right', rect: { left: 160 + GAP, top: 310 - 15, ...size } })
  })

  it('右边放不下：放同一行的左侧', () => {
    const nearRight = { left: 940, top: 300, width: 60, height: 20 }
    const placement = placeToolbar(nearRight, size, viewport, rect => (inside(rect, 970, 265) || inside(rect, 970, 340) ? 2 : 0))
    expect(placement.side).toBe('left')
    expect(placement.rect.left).toBe(940 - GAP - 82)
  })

  it('四个位置都压着：用压得最少的那个', () => {
    const placement = placeToolbar(selection, size, viewport, (rect) => {
      if (inside(rect, 130, 295)) return 5
      if (inside(rect, 130, 340)) return 4
      if (inside(rect, 240, 310)) return 3
      return 1
    })
    expect(placement.side).toBe('above')
    expect(placement.rect.top).toBe(250)
  })

  it('选区贴着视口顶部：上方放不下，直接放下方，不去探上方', () => {
    const countBlocked = vi.fn(() => 0)
    const placement = placeToolbar({ left: 100, top: 30, width: 60, height: 20 }, size, viewport, countBlocked)
    expect(placement.side).toBe('below')
    expect(placement.rect.top).toBe(30 + 20 + GAP)
    // 只探了下方一个位置
    expect(countBlocked).toHaveBeenCalledTimes(1)
  })

  it('选区贴着视口底部：下方放不下，只能放上方', () => {
    const placement = placeToolbar({ left: 100, top: 700, width: 60, height: 20 }, size, viewport, () => 3)
    expect(placement.side).toBe('above')
    expect(placement.rect.top).toBe(700 - GAP_ABOVE - 30)
  })

  it('靠近视口边缘时，上下两个位置不出视口', () => {
    const nearRight = placeToolbar({ left: 990, top: 300, width: 30, height: 20 }, size, viewport)
    expect(nearRight.rect.left).toBe(1024 - 82 - 4)
    const nearLeft = placeToolbar({ left: 0, top: 300, width: 30, height: 20 }, size, viewport)
    expect(nearLeft.rect.left).toBe(4)
  })

  it('窗口小到上下左右都放不下：维持原来的做法，放在选区上方正中，能露多少露多少', () => {
    // 选区 (40, 30) 起 40×20：上方要顶到 -20，下方要到 86，右边要到 168，左边要到 -48，视口只有 150×80
    const tiny = { width: 150, height: 80 }
    const placement = placeToolbar({ left: 40, top: 30, width: 40, height: 20 }, size, tiny, () => 9)
    expect(placement).toEqual({
      side: 'above',
      rect: { left: 40 + 20 - 41, top: 30 - GAP_ABOVE - 30, ...size }
    })
  })

  it('窗口比工具栏还窄：贴着左边缘放', () => {
    const placement = placeToolbar(selection, size, { width: 50, height: 768 })
    expect(placement.side).toBe('above')
    expect(placement.rect.left).toBe(4)
  })
})

describe('countBlockedPoints', () => {
  const original = document.elementsFromPoint
  const rect: Rect = { left: 89, top: 250, width: 82, height: 30 }

  afterEach(() => {
    document.body.innerHTML = ''
    if (original) {
      document.elementsFromPoint = original
    } else {
      // @ts-expect-error jsdom 没有 elementsFromPoint，测完还原成没有
      delete document.elementsFromPoint
    }
  })

  const stack = (...els: Element[]) => {
    document.elementsFromPoint = () => els
  }

  it('拿不到 elementsFromPoint 时一律算没挡住', () => {
    // @ts-expect-error jsdom 没有 elementsFromPoint
    delete document.elementsFromPoint
    expect(countBlockedPoints(rect)).toBe(0)
  })

  it('底下是按钮 / 链接 / 输入框：挡住了', () => {
    document.body.innerHTML = '<button id="a">播放</button><a id="b" href="/x">链接</a><input id="c"><p id="d">文字</p>'
    const button = document.querySelector('#a')!
    const link = document.querySelector('#b')!
    const input = document.querySelector('#c')!
    stack(button)
    expect(countBlockedPoints(rect)).toBe(5)
    stack(link)
    expect(countBlockedPoints(rect)).toBe(5)
    stack(input)
    expect(countBlockedPoints(rect)).toBe(5)
  })

  it('点落在可点击元素里面的文字上：也算挡住', () => {
    document.body.innerHTML = '<a href="/x"><span>封面标题</span></a>'
    const span = document.querySelector('span')!
    stack(span, span.parentElement!)
    expect(countBlockedPoints(rect)).toBe(5)
  })

  it('底下是普通文字：没挡住', () => {
    document.body.innerHTML = '<p>一段正文</p>'
    stack(document.querySelector('p')!)
    expect(countBlockedPoints(rect)).toBe(0)
  })

  it('没有语义标签、但鼠标放上去是手型的元素：也算可点击', () => {
    document.body.innerHTML = '<div id="card" style="cursor: pointer">卡片</div>'
    stack(document.querySelector('#card')!)
    expect(countBlockedPoints(rect)).toBe(5)
  })

  it('压在视频上：最上面那层不是按钮也算挡住（点一下画面是播放 / 暂停）', () => {
    document.body.innerHTML = '<div id="controls"><video></video></div>'
    const controls = document.querySelector('#controls')!
    stack(controls, controls.querySelector('video')!)
    expect(countBlockedPoints(rect)).toBe(5)
  })

  it('落在菜单条上也算挡住：工具栏的层级比菜单条低，放过去会被盖住', () => {
    document.body.insertAdjacentHTML('beforebegin', '<all-search-ui id="all-search"></all-search-ui>')
    const host = document.getElementById('all-search')!
    stack(host, document.body)
    expect(countBlockedPoints(rect)).toBe(5)
    host.remove()
  })

  it('落在工具栏自己上次停留的位置上不算挡住：探测时它已经按旧位置显示出来了', () => {
    document.body.insertAdjacentHTML('beforebegin', '<all-search-ui id="all-search"></all-search-ui>')
    const host = document.getElementById('all-search') as HTMLElement
    const shadow = host.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<div class="bar-container"></div>'
    const toolbar = shadow.querySelector('.bar-container') as HTMLElement
    let overToolbar = true
    // jsdom 没有 elementFromPoint：打桩成「这个点上是不是工具栏」
    shadow.elementFromPoint = () => (overToolbar ? toolbar : null)
    stack(host, document.body)
    expect(countBlockedPoints(rect)).toBe(0)

    // 同样落在宿主上，但那个点上不是工具栏（比如菜单条）：还是算挡住
    overToolbar = false
    expect(countBlockedPoints(rect)).toBe(5)
    host.remove()
  })

  it('只看最上面那层：底下还有按钮但被普通文字盖着，不算挡住', () => {
    document.body.innerHTML = '<p>一段正文</p><button>播放</button>'
    stack(document.querySelector('p')!, document.querySelector('button')!)
    expect(countBlockedPoints(rect)).toBe(0)
  })
})

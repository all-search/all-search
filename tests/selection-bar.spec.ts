import { describe, it, expect, vi, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import SelectionBar from '@src/components/selection-bar.vue'

/**
 * 划词工具栏的显示位置。
 * jsdom 没有布局：选区的位置、工具栏的尺寸、每个点上是什么元素，都要打桩。
 */
const selectionRect = (left: number, top: number, width: number, height: number): DOMRect => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
  toJSON: () => ({})
}) as DOMRect

/** 选区：从 (100, 300) 起，60×20；工具栏 82×30 → 上方 (89, 250)，下方 (89, 326) */
const SELECTION = selectionRect(100, 300, 60, 20)
const TOOLBAR = selectionRect(0, 0, 82, 30)

function showToolbar (): Promise<void> {
  document.dispatchEvent(new Event('selectstart'))
  document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  return nextTick().then(() => nextTick())
}

function moveTo (clientX: number, clientY: number): void {
  document.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY, bubbles: true }))
}

describe('selection-bar.vue', () => {
  let wrapper: VueWrapper | undefined
  const originalElementsFromPoint = document.elementsFromPoint

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    document.querySelectorAll('all-search-ui').forEach(el => el.remove())
    vi.restoreAllMocks()
    if (originalElementsFromPoint) {
      document.elementsFromPoint = originalElementsFromPoint
    } else {
      // @ts-expect-error jsdom 没有 elementsFromPoint，测完还原成没有
      delete document.elementsFromPoint
    }
  })

  const mountBar = (
    stack: (x: number, y: number) => Element[],
    /** 宿主元素：样式和它自己的盒子（不打桩就没有宿主） */
    host?: { style: string; rect: DOMRect }
  ): VueWrapper => {
    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => '选中的文字',
      rangeCount: 1,
      getRangeAt: () => ({ getBoundingClientRect: () => SELECTION })
    } as unknown as Selection)
    if (host) {
      document.body.insertAdjacentHTML('beforebegin', `<all-search-ui id="all-search" style="${host.style}"></all-search-ui>`)
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.id === 'all-search' && host) return host.rect
      return this.classList.contains('bar-container') ? TOOLBAR : selectionRect(0, 0, 0, 0)
    })
    document.body.innerHTML = '<button id="play">播放</button><p id="text">正文</p>'
    document.elementsFromPoint = stack
    wrapper = mount(SelectionBar, { attachTo: document.body })
    return wrapper
  }

  /** 工具栏的内联位置 */
  const position = (bar: VueWrapper): { top: string; left: string } => {
    const { top, left } = (bar.find('.bar-container').element as HTMLElement).style
    return { top, left }
  }

  it('选区上方没有可点击的：工具栏贴着选区上方（和以前一样）', async () => {
    const bar = mountBar(() => [document.querySelector('#text')!])
    await showToolbar()

    expect(bar.find('.bar-container').isVisible()).toBe(true)
    expect(position(bar)).toEqual({ top: '250px', left: '89px' })
  })

  it('选区上方是按钮：工具栏换到选区下方，不盖住按钮', async () => {
    // 上方 (89~171, 250~280) 底下是按钮，其它地方是正文
    const bar = mountBar((_x, y) => [document.querySelector(y < 300 ? '#play' : '#text')!])
    await showToolbar()

    expect(bar.find('.bar-container').isVisible()).toBe(true)
    expect(position(bar)).toEqual({ top: '326px', left: '89px' })
  })

  /*
   * 工具栏是 position: absolute，包含块是宿主。用户脚本里宿主不一定在文档开头，
   * 它的 left / top 要从宿主自己的位置算起，不能直接用文档坐标（jsdom 里没有宿主，等于文档原点）。
   * 选区在视口 (100, 300)，工具栏贴着它上方 → 视口 (89, 250)
   */
  /** 工具栏左上角在视口里的位置：宿主的位置（视口坐标）+ 工具栏相对宿主的偏移 */
  const viewportPosition = (bar: VueWrapper, hostRect: DOMRect): { top: number; left: number } => {
    const { top, left } = position(bar)
    return { top: parseFloat(top) + hostRect.top, left: parseFloat(left) + hostRect.left }
  }

  it('宿主在文档末尾（居底）：工具栏贴着选区，而不是文档末尾之外', async () => {
    const hostRect = selectionRect(0, 2468, 1280, 30)
    const bar = mountBar(() => [document.querySelector('#text')!], { style: 'position: relative', rect: hostRect })
    await showToolbar()

    expect(viewportPosition(bar, hostRect)).toEqual({ top: 250, left: 89 })
  })

  it('宿主是贴边的固定盒子（居右）：以宿主为起点，页面滚动过也不多加 scrollTop', async () => {
    const hostRect = selectionRect(1190, 0, 90, 800)
    const bar = mountBar(() => [document.querySelector('#text')!], { style: 'position: fixed', rect: hostRect })
    Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, value: 200 })
    try {
      await showToolbar()
      expect(position(bar)).toEqual({ top: '250px', left: '-1101px' })
      expect(viewportPosition(bar, hostRect)).toEqual({ top: 250, left: 89 })
    } finally {
      // @ts-expect-error 还原成 jsdom 原型的访问器
      delete document.documentElement.scrollTop
    }
  })

  it('宿主隐藏后宽度 0、贴在右边缘（居右 + 菜单条不显示）：同样贴着选区', async () => {
    const hostRect = selectionRect(1280, 0, 0, 800)
    const bar = mountBar(() => [document.querySelector('#text')!], { style: 'position: fixed', rect: hostRect })
    await showToolbar()

    expect(viewportPosition(bar, hostRect)).toEqual({ top: 250, left: 89 })
  })

  it('宿主不是定位元素（插件端）：用文档坐标', async () => {
    const bar = mountBar(() => [document.querySelector('#text')!], { style: '', rect: selectionRect(0, -200, 1280, 0) })
    Object.defineProperty(document.documentElement, 'scrollTop', { configurable: true, value: 200 })
    try {
      await showToolbar()
      expect(position(bar)).toEqual({ top: '450px', left: '89px' })
    } finally {
      // @ts-expect-error 还原成 jsdom 原型的访问器
      delete document.documentElement.scrollTop
    }
  })

  it('工具栏一直留到在别处按下鼠标（和以前一样）：鼠标移开不收起', async () => {
    const bar = mountBar(() => [document.querySelector('#text')!])
    await showToolbar()
    moveTo(900, 700)
    await nextTick()
    expect(bar.find('.bar-container').isVisible()).toBe(true)

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await nextTick()
    expect(bar.find('.bar-container').isVisible()).toBe(false)
  })
})

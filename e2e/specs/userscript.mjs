import fs from 'node:fs'
import path from 'node:path'
import {
  ARTIFACTS, USER_SCRIPT, VUE_GLOBAL, FIXTURE_URL,
  installFixture, launch, waitForMenu, measure, measureHostBox, switchMode, hoverFirstCategory,
  selectTextIn, toolbarNearSelection
} from '../lib.mjs'

export const name = 'userscript'

/** 模拟油猴环境：@require 的 Vue 全局 + GM_* 打桩，然后注入构建产物 */
export async function run ({ headless, report }) {
  for (const f of [VUE_GLOBAL, USER_SCRIPT]) {
    if (!fs.existsSync(f)) throw new Error(`缺少构建产物：${f}（先运行 pnpm build:script）`)
  }
  const vueSource = fs.readFileSync(VUE_GLOBAL, 'utf8')
  const userScript = fs.readFileSync(USER_SCRIPT, 'utf8')

  // 不带扩展启动：验证脚本自身在普通页面里能跑
  const ctx = await launch({ tag: 'userscript', headless })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', e => pageErrors.push(e.message))

  try {
    await installFixture(page)
    await page.goto(FIXTURE_URL, { waitUntil: 'load' })

    await page.addScriptTag({ content: vueSource })
    await page.evaluate(() => {
      const raw = () => {
        try { return JSON.parse(localStorage.getItem('__gm__') || '{}') } catch { return {} }
      }
      const flush = o => localStorage.setItem('__gm__', JSON.stringify(o))
      Object.assign(window, {
        GM_getValue: (k, d) => { const o = raw(); return k in o ? o[k] : d },
        GM_setValue: (k, v) => { const o = raw(); o[k] = v; flush(o) },
        GM_deleteValue: k => { const o = raw(); delete o[k]; flush(o) },
        GM_listValues: () => Object.keys(raw()),
        GM_addStyle: css => {
          const s = document.createElement('style')
          s.textContent = css
          ;(document.head || document.documentElement).appendChild(s)
          return s
        },
        GM_info: { script: { version: 'e2e' } },
        unsafeWindow: window
      })
    })
    await page.addScriptTag({ content: userScript })

    await waitForMenu(page)
    await page.waitForTimeout(800)

    const initial = await measure(page)
    report.check('脚本挂载（宿主 #all-search）', initial.host && initial.hostId === 'all-search', `id=${initial.hostId}`)
    report.check('菜单项渲染', initial.items > 0, `items=${initial.items}`)
    await page.screenshot({ path: path.join(ARTIFACTS, 'userscript-bar.png') })

    await hoverFirstCategory(page)
    const m = await measure(page)
    const p = m.popper
    report.check('浮层弹出且未被裁剪', !!p && p.hitInside && p.inViewport, p ? `rect=${p.w}x${p.h}` : 'no popper')
    report.check('浮层方向 bottom-start', !!p && p.placement === 'bottom-start', p ? `placement=${p.placement}` : '-')
    // 组件样式是否真的进了影子根：menu-item 高度应为 ~30px，而不是被 svg 撑开
    const styled = await page.evaluate(() => {
      const sr = document.querySelector('all-search-ui').shadowRoot
      const item = sr.querySelector('.as-menu-item')
      return item ? Math.round(item.getBoundingClientRect().height) : 0
    })
    report.check('影子根样式已注入', styled > 20 && styled < 60, `menu-item 高度=${styled}px`)
    await page.screenshot({ path: path.join(ARTIFACTS, 'userscript-popper.png') })

    // 居右：宿主盒子要贴在右边、和菜单条重合（以前留在左上角，是一块看不见的挡板）；
    // 切到不匹配的网址后要收没（以前隐藏规则不生效，最左边一直被挡着）。issue #96，用户脚本端
    await page.mouse.move(700, 450)
    await switchMode(page, '居右')
    await page.mouse.move(700, 450)
    await page.waitForTimeout(300)
    const rightBox = await measureHostBox(page)
    report.check(
      '居右：宿主盒子贴在右边、和菜单条重合，没有看不见的挡板',
      !!rightBox.bar && rightBox.hidden.length === 0 && Math.abs(rightBox.host.x - rightBox.bar.x) <= 1,
      `host=${JSON.stringify(rightBox.host)} bar=${JSON.stringify(rightBox.bar)} 挡住 ${rightBox.hidden.length} 个点`
    )
    await page.evaluate(() => history.pushState({}, '', '/other-page'))
    await page.waitForTimeout(1200)
    const hiddenBox = await measureHostBox(page)
    const leftEdgeFree = await page.evaluate(() => document.elementsFromPoint(40, 400)[0] !== document.querySelector('all-search-ui'))
    report.check(
      '居右：菜单条不显示时宿主收没，页面最左边点得到',
      !hiddenBox.bar && hiddenBox.hidden.length === 0 && (hiddenBox.host.w === 0 || hiddenBox.host.h === 0) && leftEdgeFree,
      `host=${JSON.stringify(hiddenBox.host)} bar=${JSON.stringify(hiddenBox.bar)} 挡住 ${hiddenBox.hidden.length} 个点`
    )
    await page.evaluate(() => history.pushState({}, '', '/s?wd=all-search-e2e'))
    await waitForMenu(page)

    // 划词工具栏以宿主为定位基准，宿主不在文档左上角时（居底在文档末尾、居右贴边）也得贴着选区。
    // 以前只在居顶布局下测：居底时工具栏一直在视口外面、纵向布局滚动后偏下、居右时跑出右边，都没被发现
    let currentMode = '居右'
    for (const [label, shown, scroll] of [['居底', true, 0], ['居底', true, 300], ['居右', true, 300], ['居右', false, 0], ['居右', false, 300]]) {
      if (label !== currentMode) {
        await page.mouse.move(700, 450)
        await switchMode(page, label)
        currentMode = label
      }
      if (!shown) await page.evaluate(() => history.pushState({}, '', '/other-page'))
      await page.waitForTimeout(shown ? 400 : 1200)
      await page.evaluate(y => window.scrollTo(0, y), scroll)
      await page.waitForTimeout(300)
      const picked = await selectTextIn(page, 500)
      const near = toolbarNearSelection(picked)
      report.check(
        `划词工具栏 · ${label}${shown ? '' : '（菜单条不显示）'} · 滚动 ${scroll}：贴着选区、在视口里`,
        near.ok,
        `选区=${JSON.stringify([picked.selection.x, picked.selection.y])} 工具栏=${JSON.stringify(picked.toolbar)} ${near.why}`
      )
      if (!shown) {
        await page.evaluate(() => history.pushState({}, '', '/s?wd=all-search-e2e'))
        await waitForMenu(page)
      }
    }
    await page.evaluate(() => window.scrollTo(0, 0))

    report.check('无脚本异常', pageErrors.length === 0, pageErrors.slice(0, 2).join('; '))
  } finally {
    await ctx.close()
  }
}

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { compileString } from 'sass'

/**
 * 影子根里 :host 规则的写法。
 *
 * jsdom 不算 :host 的样式，这类错误只有真实浏览器看得出来（e2e 里有量「看不见的挡板」）。
 * 这里退一步，至少把选择器写错这种情况在单测里拦住。
 *
 * 背景（issue #96）：纵向布局的隐藏规则写成了嵌套的 `&.as-host-hide`，编译出来是
 * `:host(.as-host-vertical).as-host-hide` —— 类名落在 :host() 外面，永远匹配不上宿主。
 * 结果居左 / 居右的用户在每个页面最左边都有一块 90px 宽、全屏高的透明盒子接着鼠标：
 * 站点左侧的导航、YouTube 的播放 / 暂停按钮都点不到。
 */
const assetsDir = path.resolve(process.cwd(), 'src', 'assets')

function compile (file: string): string {
  return compileString(fs.readFileSync(path.join(assetsDir, file), 'utf8'), { loadPaths: [assetsDir] }).css
}

/** 样式表里的全部选择器（按规则拆开，逗号分隔的再拆成单个） */
function selectorsOf (css: string): string[] {
  const result: string[] = []
  const ruleRe = /([^{}]+)\{/g
  let match: RegExpExecArray | null
  while ((match = ruleRe.exec(css)) !== null) {
    const head = match[1].trim()
    if (!head || head.startsWith('@')) continue
    for (const part of head.split(',')) {
      const selector = part.trim()
      // 嵌套块（@media 里）的上一级块名会跟着出现，跳过
      if (selector && !selector.endsWith('}')) result.push(selector)
    }
  }
  return result
}

/** :host 或 :host(...) 后面直接跟了类名：`:host(.x).y`、`:host.y` */
const classOutsideHost = /:host(?:\([^)]*\))?\.[\w-]+/

describe('layout.scss', () => {
  const css = compile('layout.scss')
  const selectors = selectorsOf(css)

  it('没有把类名写在 :host() 外面的选择器（那样写永远匹配不上宿主）', () => {
    expect(selectors.filter(selector => classOutsideHost.test(selector))).toEqual([])
  })

  it('纵向布局隐藏时把宿主收成 0 宽', () => {
    const rule = css.match(/([^{}]+)\{[^{}]*\}/g)?.find(text => text.includes('.as-host-vertical.as-host-hide') && text.includes(':host'))
    expect(rule).toBeDefined()
    expect(rule).toMatch(/:host\(\.as-host-vertical\.as-host-hide\)/)
    expect(rule).toMatch(/\{\s*width:\s*0;\s*\}/)
  })

  it('纵向布局贴边：居左 left: 0，居右 right: 0（不写的话宿主停在页面左上角）', () => {
    const declarations = (selector: string): string => {
      const rule = css.match(/([^{}]+)\{[^{}]*\}/g)?.find(text => {
        const head = text.slice(0, text.indexOf('{'))
        return head.split(',').some(part => part.trim() === selector)
      })
      return rule ? rule.slice(rule.indexOf('{')) : ''
    }
    expect(declarations(':host(.as-host-vertical.as-host-left)')).toMatch(/left:\s*0;/)
    expect(declarations(':host(.as-host-vertical.as-host-right)')).toMatch(/right:\s*0;/)
  })
})

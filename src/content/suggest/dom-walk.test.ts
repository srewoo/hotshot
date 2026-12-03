// @vitest-environment happy-dom
import { beforeEach, describe, expect, test } from 'vitest'
import { walkPage, type WalkLimits } from './dom-walk'

const OWN = 'data-hotshot-overlay'

const limits = (overrides: Partial<WalkLimits> = {}): WalkLimits => ({
  maxNodes: 1_000,
  budgetMs: 1_000,
  now: () => 0,
  ...overrides,
})

function collect(l: WalkLimits = limits()) {
  const texts: string[] = []
  const fields: string[] = []
  const result = walkPage(
    document,
    OWN,
    {
      text: (node) => texts.push(node.data.trim()),
      field: (el) => fields.push(el.value),
    },
    l,
  )
  return { texts: texts.filter(Boolean), fields, result }
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('walkPage', () => {
  test('visits text nodes and form fields in the light DOM', () => {
    document.body.innerHTML =
      '<p>alpha</p><input value="beta"><textarea>gamma</textarea><div>delta</div>'
    const { texts, fields } = collect()
    expect(texts).toContain('alpha')
    expect(texts).toContain('delta')
    expect(fields).toEqual(['beta', 'gamma'])
  })

  test('descends into OPEN shadow roots, nested ones included', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const outer = host.attachShadow({ mode: 'open' })
    outer.innerHTML = '<span>in the shadow</span><div id="inner"></div>'
    const inner = (outer.querySelector('#inner') as HTMLElement).attachShadow({ mode: 'open' })
    inner.innerHTML = '<input value="deep field">'

    const { texts, fields } = collect()
    expect(texts).toContain('in the shadow')
    expect(fields).toEqual(['deep field'])
  })

  test('cannot enter a CLOSED shadow root, and does not pretend to', () => {
    const host = document.createElement('div')
    document.body.append(host)
    host.attachShadow({ mode: 'closed' }).innerHTML = '<span>sealed</span>'
    expect(collect().texts).not.toContain('sealed')
  })

  test('skips script, style and template content', () => {
    document.body.innerHTML =
      '<script>var secret = 1</script><style>.a{}</style><template><b>tpl</b></template><p>kept</p>'
    const { texts } = collect()
    expect(texts).toEqual(['kept'])
  })

  test("skips Hotshot's own UI host and everything under it", () => {
    document.body.innerHTML = `<div ${OWN}><p>our toast</p><input value="ours"></div><p>theirs</p>`
    const { texts, fields } = collect()
    expect(texts).toEqual(['theirs'])
    expect(fields).toEqual([])
  })

  test('stops at the node cap and says so', () => {
    document.body.innerHTML = Array.from({ length: 50 }, (_, i) => `<p>n${i}</p>`).join('')
    const { texts, result } = collect(limits({ maxNodes: 10 }))
    expect(result.stop).toBe('node-cap')
    expect(result.visited).toBe(10)
    expect(texts.length).toBeLessThan(50)
  })

  test('stops at the time budget and says so', () => {
    document.body.innerHTML = Array.from({ length: 400 }, () => '<p>x</p>').join('')
    let clock = 0
    const { result } = collect(limits({ budgetMs: 5, now: () => (clock += 1) }))
    expect(result.stop).toBe('time-budget')
  })

  test('reports completion when nothing was cut short', () => {
    document.body.innerHTML = '<p>small page</p>'
    expect(collect().result.stop).toBe('complete')
  })
})

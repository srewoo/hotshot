import { describe, expect, test } from 'vitest'
import {
  describeEnvironment,
  effectiveTemplates,
  placeholderValues,
  renderTemplate,
  renderTitleTemplate,
  ticketTemplatesSchema,
  MAX_TITLE_TEMPLATE,
  PLACEHOLDERS,
} from './ticket-template'
import { renderTicketText } from './ticket-text'
import { DEFAULT_SETTINGS } from '../storage/settings-repo'
import type { CaptureFacts } from './capture-context'

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

const facts: CaptureFacts = {
  url: 'https://app.example.com/orders/412?tab=items',
  title: 'Order 412',
  viewportWidth: 1440,
  viewportHeight: 900,
  devicePixelRatio: 2,
  userAgent: UA,
  capturedAt: new Date('2026-09-02T14:30:05.123Z'),
}

describe('describeEnvironment', () => {
  test.each([
    [UA, 'Chrome 126', 'macOS'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0 Safari/537.36 Edg/126.0.1', 'Edge 126', 'Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0', 'Firefox 128', 'Linux'],
    ['Mozilla/5.0 (X11; CrOS x86_64 1) Chrome/126.0 Safari/537.36', 'Chrome 126', 'ChromeOS'],
    ['curl/8', 'Unknown', 'Unknown'],
  ])('%s', (ua, browser, os) => {
    expect(describeEnvironment(ua)).toEqual({ browser, os })
  })
})

describe('renderTemplate', () => {
  const values = placeholderValues(facts)

  test('renders every placeholder in the vocabulary', () => {
    const template = PLACEHOLDERS.map((name) => `${name}={${name}}`).join(' | ')
    const out = renderTemplate(template, values)

    expect(out.unknown).toEqual([])
    expect(out.text).toBe(
      'title=Order 412 | url=https://app.example.com/orders/412?tab=items | host=app.example.com | ' +
        'date=2026-09-02 | time=14:30:05 | viewport=1440×900 | browser=Chrome 126 | os=macOS',
    )
  })

  test('leaves unknown placeholders literal and reports them once', () => {
    const out = renderTemplate('{tittle} {title} {tittle} {nope}', values)
    expect(out.text).toBe('{tittle} Order 412 {tittle} {nope}')
    expect(out.unknown).toEqual(['tittle', 'nope'])
  })

  test('limits the length of the rendered text', () => {
    expect(renderTemplate('x'.repeat(50), values, 10).text).toHaveLength(10)
  })

  test('a title collapses to one line and is length-limited', () => {
    const out = renderTitleTemplate(`a\n\n  b ${'z'.repeat(500)}`, values)
    expect(out.text.startsWith('a b z')).toBe(true)
    expect(out.text.length).toBeLessThanOrEqual(MAX_TITLE_TEMPLATE)
  })

  test('an untitled page falls back to the host', () => {
    expect(placeholderValues({ ...facts, title: '  ' }).title).toBe('app.example.com')
  })
})

describe('effectiveTemplates', () => {
  const templates = ticketTemplatesSchema.parse({
    description: 'global body',
    perProvider: { jira: { title: 'JIRA {title}' }, slack: { description: 'slack body' } },
  })

  test('a per-service override wins, field by field', () => {
    expect(effectiveTemplates('{title}', templates, 'jira')).toEqual({ title: 'JIRA {title}', description: 'global body' })
    expect(effectiveTemplates('{title}', templates, 'slack')).toEqual({ title: '{title}', description: 'slack body' })
  })

  test('a service with no override inherits the default', () => {
    expect(effectiveTemplates('{title}', templates, 'linear')).toEqual({ title: '{title}', description: 'global body' })
  })
})

describe('ticketTemplatesSchema', () => {
  test('rejects an over-long description and an unknown service', () => {
    expect(ticketTemplatesSchema.safeParse({ description: 'x'.repeat(2001), perProvider: {} }).success).toBe(false)
    expect(ticketTemplatesSchema.safeParse({ description: '', perProvider: { dropbox: {} } }).success).toBe(false)
  })
})

describe('renderTicketText', () => {
  test('default settings keep the FR-18 title and use the standard context lines', () => {
    const out = renderTicketText(DEFAULT_SETTINGS, 'jira', facts)
    expect(out.title).toBe('Order 412 — 2026-09-02')
    expect(out.description).toBeNull()
  })

  test('applies a per-service title and description', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      ticketTemplates: { description: '', perProvider: { linear: { title: '[{host}] {title}', description: 'At {url} ({viewport})' } } },
    }
    const out = renderTicketText(settings, 'linear', facts)
    expect(out.title).toBe('[app.example.com] Order 412')
    expect(out.description).toBe('At https://app.example.com/orders/412?tab=items (1440×900)')
  })

  test('browser and os stay empty while the user-agent switch is off', () => {
    const settings = { ...DEFAULT_SETTINGS, titleTemplate: '{title} {browser}', ticketTemplates: { description: 'on {os}', perProvider: {} } }
    const off = renderTicketText(settings, 'jira', facts)
    expect(off.title).toBe('Order 412')
    expect(off.description).toBe('on ')

    const on = renderTicketText(
      { ...settings, autoContext: { ...settings.autoContext, userAgent: true } },
      'jira',
      facts,
    )
    expect(on.title).toBe('Order 412 Chrome 126')
    expect(on.description).toBe('on macOS')
  })

  test('a description placeholder for a switched-off field renders empty', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      autoContext: { ...DEFAULT_SETTINGS.autoContext, url: false },
      ticketTemplates: { description: 'URL:{url}', perProvider: {} },
    }
    expect(renderTicketText(settings, 'jira', facts).description).toBe('URL:')
  })
})

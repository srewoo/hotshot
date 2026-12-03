import { z } from 'zod'
import type { CaptureFacts } from './capture-context'

/**
 * User-editable ticket text (PRD FR-18, extended).
 *
 * A title template and a description template, global with an optional
 * per-service override. Placeholders are rendered from the same facts as the
 * auto-context (FR-17). An UNKNOWN placeholder is left literal — silently
 * swallowing `{tittle}` would ship an empty title and hide the typo — and is
 * reported so Settings can flag it in the live preview.
 */

export const PLACEHOLDERS = [
  'title', 'url', 'host', 'date', 'time', 'viewport', 'browser', 'os',
] as const
export type Placeholder = (typeof PLACEHOLDERS)[number]

export const MAX_TITLE_TEMPLATE = 200
export const MAX_DESCRIPTION_TEMPLATE = 2000

export const TEMPLATE_PROVIDERS = [
  'jira', 'linear', 'clickup', 'asana', 'trello', 'notion', 'slack',
] as const

const override = z.object({
  title: z.string().max(MAX_TITLE_TEMPLATE).optional(),
  description: z.string().max(MAX_DESCRIPTION_TEMPLATE).optional(),
})

export const ticketTemplatesSchema = z.object({
  /** Empty means "use the standard context lines" (FR-17). */
  description: z.string().max(MAX_DESCRIPTION_TEMPLATE),
  perProvider: z.record(z.enum(TEMPLATE_PROVIDERS), override),
})
export type TicketTemplates = z.infer<typeof ticketTemplatesSchema>

export const DEFAULT_TICKET_TEMPLATES: TicketTemplates = { description: '', perProvider: {} }

export interface Environment {
  readonly browser: string
  readonly os: string
}

/** Coarse and deliberately so: a template wants "Chrome 126 on macOS". */
export function describeEnvironment(userAgent: string): Environment {
  const pick = (patterns: ReadonlyArray<readonly [RegExp, string]>): string => {
    for (const [pattern, name] of patterns) {
      const match = pattern.exec(userAgent)
      if (match) return match[1] ? `${name} ${match[1].split('.')[0]}` : name
    }
    return 'Unknown'
  }
  const browser = pick([
    [/Edg\/([\d.]+)/, 'Edge'],
    [/OPR\/([\d.]+)/, 'Opera'],
    [/Firefox\/([\d.]+)/, 'Firefox'],
    [/Chrome\/([\d.]+)/, 'Chrome'],
    [/Version\/([\d.]+).*Safari/, 'Safari'],
  ])
  const os = pick([
    [/Windows NT/, 'Windows'],
    [/CrOS/, 'ChromeOS'],
    [/Android/, 'Android'],
    [/iPhone|iPad/, 'iOS'],
    [/Mac OS X/, 'macOS'],
    [/Linux/, 'Linux'],
  ])
  return { browser, os }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/**
 * Which placeholders may resolve to a value. Anything outside the set renders
 * as an empty string, so a field the user switched off in Settings (FR-17)
 * cannot leak back in through a template.
 */
export type AllowedFields = ReadonlySet<Placeholder>

export const ALL_PLACEHOLDERS: AllowedFields = new Set(PLACEHOLDERS)

export function placeholderValues(
  facts: CaptureFacts,
  allowed: AllowedFields = ALL_PLACEHOLDERS,
): Record<Placeholder, string> {
  const [date = '', time = ''] = facts.capturedAt.toISOString().replace(/\.\d{3}Z$/, '').split('T')
  const env = describeEnvironment(facts.userAgent)
  const out: Record<Placeholder, string> = {
    title: facts.title.trim() || hostOf(facts.url),
    url: facts.url,
    host: hostOf(facts.url),
    date,
    time,
    viewport: `${facts.viewportWidth}×${facts.viewportHeight}`,
    browser: env.browser,
    os: env.os,
  }
  for (const name of PLACEHOLDERS) if (!allowed.has(name)) out[name] = ''
  return out
}

export interface Rendered {
  readonly text: string
  /** Placeholder names that are not in the vocabulary, left literal in `text`. */
  readonly unknown: readonly string[]
}

const TOKEN = /\{(\w+)\}/g
const isKnown = (name: string): name is Placeholder =>
  (PLACEHOLDERS as readonly string[]).includes(name)

export function renderTemplate(
  template: string,
  values: Record<Placeholder, string>,
  maxLength: number = MAX_DESCRIPTION_TEMPLATE,
): Rendered {
  const unknown = new Set<string>()
  const text = template
    .replace(TOKEN, (match, name: string) => {
      if (isKnown(name)) return values[name]
      unknown.add(name)
      return match
    })
    .slice(0, maxLength)
  return { text, unknown: [...unknown] }
}

/** Single-line collapse for titles, which cannot carry newlines. */
export function renderTitleTemplate(template: string, values: Record<Placeholder, string>): Rendered {
  const rendered = renderTemplate(template, values, MAX_TITLE_TEMPLATE)
  return { ...rendered, text: rendered.text.replace(/\s+/g, ' ').trim() }
}

export interface EffectiveTemplates {
  readonly title: string
  /** Empty means the standard auto-context lines. */
  readonly description: string
}

/** Per-service override wins, then the global default. */
export function effectiveTemplates(
  globalTitle: string,
  templates: TicketTemplates,
  provider: string,
): EffectiveTemplates {
  const own = (templates.perProvider as Record<string, z.infer<typeof override> | undefined>)[provider]
  return {
    title: own?.title?.trim() ? own.title : globalTitle,
    description: own?.description ? own.description : templates.description,
  }
}

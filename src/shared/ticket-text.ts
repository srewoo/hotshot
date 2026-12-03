import type { Settings } from '../storage/settings-repo'
import type { CaptureFacts } from './capture-context'
import {
  effectiveTemplates,
  placeholderValues,
  renderTemplate,
  renderTitleTemplate,
  PLACEHOLDERS,
  type AllowedFields,
  type Placeholder,
} from './ticket-template'

/**
 * Applies the user's templates to one capture for one service.
 *
 * Gating rule (FR-17): a placeholder backed by a field the user switched off
 * under "Context attached to tickets" renders empty in the DESCRIPTION. In the
 * title only the user-agent-derived ones are gated — the title is the thing
 * the user typed a template for, and `{title}` going blank because the page
 * title toggle is off would break the default template.
 */

type Toggles = Settings['autoContext']

function allowed(toggles: Toggles, forDescription: boolean): AllowedFields {
  const off = new Set<Placeholder>()
  if (!toggles.userAgent) off.add('browser').add('os')
  if (forDescription) {
    if (!toggles.url) off.add('url').add('host')
    if (!toggles.title) off.add('title')
    if (!toggles.viewport) off.add('viewport')
    if (!toggles.timestamp) off.add('date').add('time')
  }
  return new Set(PLACEHOLDERS.filter((name) => !off.has(name)))
}

export interface TicketText {
  readonly title: string
  /** Null when no description template applies: use the standard context lines. */
  readonly description: string | null
}

export function renderTicketText(
  settings: Settings,
  provider: string,
  facts: CaptureFacts,
): TicketText {
  const templates = effectiveTemplates(settings.titleTemplate, settings.ticketTemplates, provider)
  const toggles = settings.autoContext

  const titleValues = placeholderValues(facts, allowed(toggles, false))
  const title = renderTitleTemplate(templates.title, titleValues).text
  const fallback = titleValues.host || 'Hotshot capture'

  const description = templates.description
    ? renderTemplate(templates.description, placeholderValues(facts, allowed(toggles, true))).text
    : null

  return { title: title || fallback, description }
}

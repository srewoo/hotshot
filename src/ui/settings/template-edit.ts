import type { Settings } from '../../storage/settings-repo'
import type { TEMPLATE_PROVIDERS, TicketTemplates as Templates } from '../../shared/ticket-template'

export type Scope = 'all' | (typeof TEMPLATE_PROVIDERS)[number]

/** The settings patch for one edit of a template field, global or per-service. */
export function ticketTemplateEdit(
  settings: Settings,
  scope: Scope,
  field: 'title' | 'description',
  value: string,
): Partial<Settings> {
  if (scope === 'all') {
    return field === 'title'
      ? { titleTemplate: value }
      : { ticketTemplates: { ...settings.ticketTemplates, description: value } }
  }
  const current = settings.ticketTemplates.perProvider[scope] ?? {}
  const next = { ...current, [field]: value }
  const perProvider: Templates['perProvider'] = { ...settings.ticketTemplates.perProvider }
  // Both empty: drop the override so the service inherits the default again.
  if (!next.title && !next.description) delete perProvider[scope]
  else perProvider[scope] = next
  return { ticketTemplates: { ...settings.ticketTemplates, perProvider } }
}

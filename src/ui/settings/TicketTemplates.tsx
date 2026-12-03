import { useState } from 'preact/hooks'
import { ticketTemplateEdit, type Scope } from './template-edit'
import type { Settings } from '../../storage/settings-repo'
import { buildAutoContext, type CaptureFacts } from '../../shared/capture-context'
import { renderTicketText } from '../../shared/ticket-text'
import {
  MAX_DESCRIPTION_TEMPLATE,
  MAX_TITLE_TEMPLATE,
  PLACEHOLDERS,
  TEMPLATE_PROVIDERS,
  placeholderValues,
  renderTemplate,
} from '../../shared/ticket-template'

/**
 * Ticket title and description templates (FR-18, extended), with a live
 * preview. A global default plus an optional override per service; a field
 * left empty on a service inherits the default.
 */

const SAMPLE: CaptureFacts = {
  url: 'https://app.example.com/orders/412?tab=items',
  title: 'Order 412 — Acme',
  viewportWidth: 1440,
  viewportHeight: 900,
  devicePixelRatio: 2,
  userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
  capturedAt: new Date('2026-09-02T14:30:05Z'),
}

const LABELS: Record<(typeof TEMPLATE_PROVIDERS)[number], string> = {
  jira: 'Jira', linear: 'Linear', clickup: 'ClickUp', asana: 'Asana',
  trello: 'Trello', notion: 'Notion', slack: 'Slack',
}

export function TicketTemplates(props: {
  settings: Settings
  patch: (update: Partial<Settings>) => Promise<void>
}) {
  const { settings, patch } = props
  const [scope, setScope] = useState<Scope>('all')

  const own = scope === 'all' ? null : (settings.ticketTemplates.perProvider[scope] ?? {})
  const title = scope === 'all' ? settings.titleTemplate : (own?.title ?? '')
  const description = scope === 'all' ? settings.ticketTemplates.description : (own?.description ?? '')

  const provider = scope === 'all' ? 'jira' : scope
  const rendered = renderTicketText(settings, provider, SAMPLE)
  const values = placeholderValues(SAMPLE)
  const unknown = [
    ...renderTemplate(title, values, MAX_TITLE_TEMPLATE).unknown,
    ...renderTemplate(description, values).unknown,
  ]
  const standard = buildAutoContext(SAMPLE, settings.autoContext).join('\n')

  return (
    <div style={{ border: '1px solid var(--hs-border)', borderRadius: 'var(--hs-r-2)', padding: 14 }}>
      <div class="row" style={{ padding: 0, marginBottom: 8 }}>
        <label for="tpl-scope">Applies to</label>
        <select id="tpl-scope" value={scope} onChange={(e) => setScope((e.target as HTMLSelectElement).value as Scope)}>
          <option value="all">All services (default)</option>
          {TEMPLATE_PROVIDERS.map((id) => <option key={id} value={id}>{LABELS[id]} only</option>)}
        </select>
      </div>

      <label for="tpl-title" class="dim" style={{ fontSize: 11 }}>Title</label>
      <input
        id="tpl-title"
        class="mono"
        style={{ width: '100%' }}
        maxLength={MAX_TITLE_TEMPLATE}
        placeholder={scope === 'all' ? '' : 'Inherit the default'}
        value={title}
        onInput={(e) => void patch(ticketTemplateEdit(settings, scope, 'title', (e.target as HTMLInputElement).value))}
      />

      <label for="tpl-desc" class="dim" style={{ fontSize: 11, display: 'block', marginTop: 8 }}>
        Description / comment
      </label>
      <textarea
        id="tpl-desc"
        class="mono"
        rows={5}
        style={{ width: '100%' }}
        maxLength={MAX_DESCRIPTION_TEMPLATE}
        placeholder="Empty: post the standard context lines"
        value={description}
        onInput={(e) => void patch(ticketTemplateEdit(settings, scope, 'description', (e.target as HTMLTextAreaElement).value))}
      />

      <p class="dim" style={{ fontSize: 11, margin: '6px 0 0' }}>
        {PLACEHOLDERS.map((name) => `{${name}}`).join(' ')}
      </p>
      {unknown.length > 0 ? (
        <p class="err" role="alert" style={{ fontSize: 11, margin: '6px 0 0' }}>
          Not a placeholder, left as typed: {unknown.map((name) => `{${name}}`).join(' ')}
        </p>
      ) : null}

      <p class="dim" style={{ fontSize: 11, margin: '10px 0 2px' }}>Preview</p>
      <p class="num" style={{ margin: 0, fontSize: 12 }}>{rendered.title}</p>
      <pre class="num" style={{ margin: '4px 0 0', fontSize: 11, whiteSpace: 'pre-wrap' }}>
        {rendered.description ?? standard}
      </pre>
      <p class="dim" style={{ fontSize: 11, margin: '6px 0 0' }}>
        A placeholder for a field switched off under “Context attached to tickets” renders empty
        in the description. Browser and OS follow the user-agent switch everywhere.
      </p>
    </div>
  )
}

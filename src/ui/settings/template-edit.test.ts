import { describe, expect, test } from 'vitest'
import { ticketTemplateEdit } from './template-edit'
import { createSettingsRepo, DEFAULT_SETTINGS } from '../../storage/settings-repo'
import type { StorageArea } from '../../storage/token-repo'

describe('ticketTemplateEdit', () => {
  test('editing "all" changes the global title and description', () => {
    expect(ticketTemplateEdit(DEFAULT_SETTINGS, 'all', 'title', 'T')).toEqual({ titleTemplate: 'T' })
    expect(ticketTemplateEdit(DEFAULT_SETTINGS, 'all', 'description', 'D').ticketTemplates?.description).toBe('D')
  })

  test('editing a service creates an override', () => {
    const patch = ticketTemplateEdit(DEFAULT_SETTINGS, 'jira', 'title', 'J {title}')
    expect(patch.ticketTemplates?.perProvider).toEqual({ jira: { title: 'J {title}' } })
  })

  test('clearing both fields drops the override so it inherits again', () => {
    const base = { ...DEFAULT_SETTINGS, ticketTemplates: { description: '', perProvider: { jira: { title: 'x' } } } }
    const patch = ticketTemplateEdit(base, 'jira', 'title', '')
    expect(patch.ticketTemplates?.perProvider).toEqual({})
  })
})

describe('settings migration', () => {
  function area(initial: unknown): StorageArea {
    const data: Record<string, unknown> = { 'hotshot.settings': initial }
    return {
      get: async (keys) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
      set: async (items) => void Object.assign(data, items),
      remove: async () => undefined,
    }
  }

  test('1.2 settings with no ticketTemplates keep everything else', async () => {
    const { ticketTemplates: _omit, ...old } = DEFAULT_SETTINGS
    const read = await createSettingsRepo(area({ ...old, retention: '30d' })).read()
    expect(read.retention).toBe('30d')
    expect(read.ticketTemplates).toEqual(DEFAULT_SETTINGS.ticketTemplates)
  })

  test('corrupt templates fall back to defaults without resetting other settings', async () => {
    const read = await createSettingsRepo(
      area({ ...DEFAULT_SETTINGS, retention: '30d', ticketTemplates: { description: 5 } }),
    ).read()
    expect(read.retention).toBe('30d')
    expect(read.ticketTemplates).toEqual(DEFAULT_SETTINGS.ticketTemplates)
  })
})

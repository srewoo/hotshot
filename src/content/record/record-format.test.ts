import { describe, expect, test } from 'vitest'
import {
  browserProbe,
  extensionForMime,
  fallbackBlobType,
  fallbackNotice,
  pickMimeType,
} from './record-format'

const only = (...supported: string[]) => (type: string) => supported.includes(type)
const all = () => true
const none = () => false

describe('pickMimeType: mp4 requested', () => {
  test('uses baseline H.264 + AAC when audio is present and supported', () => {
    const choice = pickMimeType({ format: 'mp4', hasAudio: true, isTypeSupported: all })
    expect(choice).toEqual({
      mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      format: 'mp4',
      fellBack: false,
    })
  })

  test('uses a video-only codec list when there is no audio', () => {
    const choice = pickMimeType({ format: 'mp4', hasAudio: false, isTypeSupported: all })
    expect(choice.mimeType).toBe('video/mp4;codecs=avc1.42E01E')
  })

  test('with audio, never picks a video-only mp4 type that would drop it', () => {
    const choice = pickMimeType({
      format: 'mp4',
      hasAudio: true,
      isTypeSupported: only('video/mp4;codecs=avc1.42E01E', 'video/webm'),
    })
    expect(choice.format).toBe('webm')
    expect(choice.fellBack).toBe(true)
  })

  test('walks down to bare avc1 + opus when AAC is unavailable', () => {
    const choice = pickMimeType({
      format: 'mp4',
      hasAudio: true,
      isTypeSupported: only('video/mp4;codecs=avc1,opus'),
    })
    expect(choice.mimeType).toBe('video/mp4;codecs=avc1,opus')
  })

  test('accepts the bare container as a last mp4 resort', () => {
    const choice = pickMimeType({ format: 'mp4', hasAudio: true, isTypeSupported: only('video/mp4') })
    expect(choice).toEqual({ mimeType: 'video/mp4', format: 'mp4', fellBack: false })
  })

  test('falls back to WebM and flags it when no mp4 type is supported', () => {
    const choice = pickMimeType({
      format: 'mp4',
      hasAudio: false,
      isTypeSupported: only('video/webm;codecs=vp9'),
    })
    expect(choice).toEqual({ mimeType: 'video/webm;codecs=vp9', format: 'webm', fellBack: true })
  })

  test('falls back to the browser default when nothing at all is supported', () => {
    const choice = pickMimeType({ format: 'mp4', hasAudio: false, isTypeSupported: none })
    expect(choice).toEqual({ mimeType: '', format: 'webm', fellBack: true })
  })
})

describe('pickMimeType: webm requested', () => {
  test('prefers VP9 + opus and never reports a fallback', () => {
    const choice = pickMimeType({ format: 'webm', hasAudio: true, isTypeSupported: all })
    expect(choice).toEqual({ mimeType: 'video/webm;codecs=vp9,opus', format: 'webm', fellBack: false })
  })

  test('does not probe mp4 even when it is supported', () => {
    const probed: string[] = []
    pickMimeType({
      format: 'webm',
      hasAudio: false,
      isTypeSupported: (type) => {
        probed.push(type)
        return true
      },
    })
    expect(probed.some((type) => type.startsWith('video/mp4'))).toBe(false)
  })

  test('degrades through vp8 to bare webm', () => {
    expect(
      pickMimeType({ format: 'webm', hasAudio: false, isTypeSupported: only('video/webm;codecs=vp8') })
        .mimeType,
    ).toBe('video/webm;codecs=vp8')
    expect(
      pickMimeType({ format: 'webm', hasAudio: false, isTypeSupported: only('video/webm') }).mimeType,
    ).toBe('video/webm')
  })

  test('returns an empty mime type (browser default) when unsupported, no fallback flag', () => {
    expect(pickMimeType({ format: 'webm', hasAudio: false, isTypeSupported: none })).toEqual({
      mimeType: '',
      format: 'webm',
      fellBack: false,
    })
  })
})

describe('helpers', () => {
  test('extensionForMime follows the blob type', () => {
    expect(extensionForMime('video/mp4;codecs=avc1')).toBe('mp4')
    expect(extensionForMime('VIDEO/MP4')).toBe('mp4')
    expect(extensionForMime('video/webm;codecs=vp9')).toBe('webm')
    expect(extensionForMime('')).toBe('webm')
  })

  test('fallbackBlobType maps each format', () => {
    expect(fallbackBlobType('mp4')).toBe('video/mp4')
    expect(fallbackBlobType('webm')).toBe('video/webm')
  })

  test('fallbackNotice is only present on a fallback', () => {
    expect(fallbackNotice({ mimeType: 'x', format: 'webm', fellBack: true })).toContain('WebM')
    expect(fallbackNotice({ mimeType: 'x', format: 'mp4', fellBack: false })).toBeNull()
  })

  test('browserProbe is false without MediaRecorder and delegates when present', () => {
    const original = globalThis.MediaRecorder
    Reflect.deleteProperty(globalThis, 'MediaRecorder')
    expect(browserProbe()('video/mp4')).toBe(false)
    globalThis.MediaRecorder = {
      isTypeSupported: (type: string) => type === 'video/mp4',
    } as unknown as typeof MediaRecorder
    expect(browserProbe()('video/mp4')).toBe(true)
    expect(browserProbe()('video/webm')).toBe(false)
    globalThis.MediaRecorder = original
  })
})

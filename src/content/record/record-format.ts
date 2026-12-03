/**
 * Choosing a recording container (PRD §10).
 *
 * MediaRecorder can encode MP4 only from Chrome 126, while the manifest's
 * floor is Chrome 116 — so MP4 is never assumed, it is detected with
 * `isTypeSupported` and WebM is the guaranteed fallback. Everything here is
 * pure: the support probe is injected, which is what makes it testable.
 */

export type RecordFormat = 'webm' | 'mp4'

export const DEFAULT_RECORD_FORMAT: RecordFormat = 'mp4'

export type SupportProbe = (mimeType: string) => boolean

/**
 * Candidates in preference order. H.264 Baseline (avc1.42E01E) is first
 * because it plays everywhere; the bare `avc1` and `video/mp4` entries let
 * Chrome choose its own profile on builds that reject explicit levels.
 */
const MP4_WITH_AUDIO: readonly string[] = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,opus',
  'video/mp4;codecs=avc1,opus',
  // Container only: Chrome picks default codecs, which include audio.
  'video/mp4',
]

const MP4_VIDEO_ONLY: readonly string[] = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
]

const WEBM_CANDIDATES: readonly string[] = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
]

export interface MimeRequest {
  readonly format: RecordFormat
  readonly hasAudio: boolean
  readonly isTypeSupported: SupportProbe
}

export interface MimeChoice {
  /** Empty string means "let the browser choose"; nothing listed was supported. */
  readonly mimeType: string
  /** The container actually in use, which is what the file extension follows. */
  readonly format: RecordFormat
  /** True when MP4 was asked for and WebM is what the user is getting. */
  readonly fellBack: boolean
}

function firstSupported(candidates: readonly string[], probe: SupportProbe): string | undefined {
  return candidates.find((type) => probe(type))
}

/**
 * Picks the mime type for a recording.
 *
 * MP4 is tried first when requested, with an audio-capable codec list when
 * audio is present so a voice-over is muxed rather than dropped. If no MP4
 * type is supported the result is WebM with `fellBack: true`.
 */
export function pickMimeType(request: MimeRequest): MimeChoice {
  const { format, hasAudio, isTypeSupported } = request

  if (format === 'mp4') {
    const mp4 = firstSupported(hasAudio ? MP4_WITH_AUDIO : MP4_VIDEO_ONLY, isTypeSupported)
    if (mp4) return { mimeType: mp4, format: 'mp4', fellBack: false }
  }

  const webm = firstSupported(WEBM_CANDIDATES, isTypeSupported)
  return { mimeType: webm ?? '', format: 'webm', fellBack: format === 'mp4' }
}

/** The mime type a blob should carry when the recorder reported none. */
export function fallbackBlobType(format: RecordFormat): string {
  return format === 'mp4' ? 'video/mp4' : 'video/webm'
}

/** File extension for a recorded blob's mime type; WebM unless it says MP4. */
export function extensionForMime(mimeType: string): RecordFormat {
  return mimeType.toLowerCase().startsWith('video/mp4') ? 'mp4' : 'webm'
}

/** Human note for the UI when MP4 was requested but WebM was used; else null. */
export function fallbackNotice(choice: MimeChoice): string | null {
  return choice.fellBack ? 'MP4 is not supported by this Chrome — recording as WebM' : null
}

/** Probe bound to the real MediaRecorder; false where MediaRecorder is absent. */
export function browserProbe(): SupportProbe {
  return (type) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)
}

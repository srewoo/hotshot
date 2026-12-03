import { ibanValid, luhnValid, shannonEntropy } from './checksums'

/**
 * Sensitive-text detectors (PRD FR-45).
 *
 * Pure string functions: text in, offsets out. No DOM, no storage, no network
 * and no logging — the text being scanned is the user's page, and the privacy
 * guarantee is that it is read only to draw a rectangle over it (PRD §6).
 *
 * The bias is deliberately toward precision. A suggestion the user has to
 * dismiss costs a click; a page that is half dashed boxes trains them to hit
 * "apply all" without looking, which defeats the review step. So every
 * pattern that can false-positive on ordinary prose (card numbers, phone
 * numbers, hashes) is gated by a checksum, a separator rule or an entropy
 * floor, and the residual ambiguities are listed in the tests.
 */

export type DetectionKind =
  | 'email'
  | 'phone'
  | 'card'
  | 'iban'
  | 'ssn'
  | 'jwt'
  | 'secret'
  | 'ipv4'
  | 'password'

export interface Detection {
  readonly kind: DetectionKind
  /** Offsets into the scanned string, end exclusive. */
  readonly start: number
  readonly end: number
}

/** Longer input is skipped, not truncated: a regex over a megabyte text node is the budget risk. */
export const MAX_SCAN_LENGTH = 20_000

type Finder = (text: string) => Detection[]

function matches(text: string, pattern: RegExp, kind: DetectionKind, accept: (m: string) => boolean): Detection[] {
  const found: Detection[] = []
  for (const m of text.matchAll(pattern)) {
    const value = m[0]
    if (m.index !== undefined && accept(value)) {
      found.push({ kind, start: m.index, end: m.index + value.length })
    }
  }
  return found
}

const NOT_AN_EMAIL_TLD = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'css', 'js', 'ico'])

const EMAIL =
  /(?<![\w.+%-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.){1,8}[A-Za-z]{2,24}(?![\w-])/g

const findEmail: Finder = (text) =>
  matches(text, EMAIL, 'email', (m) => {
    const tld = m.slice(m.lastIndexOf('.') + 1).toLowerCase()
    // `logo@2x.png` is a retina asset name, not a mailbox.
    return !NOT_AN_EMAIL_TLD.has(tld)
  })

/**
 * Three shapes, each requiring structure a bare digit run lacks: `+` country
 * code, North American grouping, or a national trunk-zero grouping. A plain
 * ten-digit number is an order id as often as a phone number, so it is not
 * suggested.
 */
const PHONE_INTL = /(?<![\w+])\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}(?![\w])/g
const PHONE_NANP =
  /(?<![\w.-])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?![\w-])/g
const PHONE_NATIONAL = /(?<![\w.-])0\d{1,4}[ -]\d{3,4}[ -]\d{3,4}(?![\w-])/g

const digitCount = (value: string): number => value.replace(/\D/g, '').length

const findPhone: Finder = (text) => [
  ...matches(text, PHONE_INTL, 'phone', (m) => {
    const digits = digitCount(m)
    return digits >= 8 && digits <= 15
  }),
  ...matches(text, PHONE_NANP, 'phone', () => true),
  ...matches(text, PHONE_NATIONAL, 'phone', (m) => digitCount(m) >= 9 && digitCount(m) <= 12),
]

/** 4-4-4-x, Amex 4-6-5 / Diners 4-6-4, or an unbroken 13-19 digits. */
const CARD =
  /(?<![\w-])(?:\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|\d{4}([ -])\d{6}\2\d{4,5}|\d{13,19})(?![\w-])/g

const findCard: Finder = (text) =>
  matches(text, CARD, 'card', (m) => {
    const digits = m.replace(/\D/g, '')
    if (digits.length < 13 || digits.length > 19) return false
    // Card networks issue from 2xxx–6xxx. Excluding the rest drops 13-digit
    // millisecond timestamps (1…) which pass Luhn one time in ten.
    if (!/^[2-6]/.test(digits)) return false
    if (/^(\d)\1+$/.test(digits)) return false
    return luhnValid(digits)
  })

const IBAN = /(?<![\w])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?(?![\w])/g

const findIban: Finder = (text) =>
  matches(text, IBAN, 'iban', (m) => ibanValid(m.replace(/ /g, '')))

/** Area 000/666/9xx, group 00 and serial 0000 are never issued. */
const SSN = /(?<![\d-])(?!000|666|9\d\d)\d{3}([- ])(?!00)\d{2}\1(?!0000)\d{4}(?![\d-])/g

const findSsn: Finder = (text) => matches(text, SSN, 'ssn', () => true)

const JWT = /(?<![\w-])eyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?![\w-])/g

const findJwt: Finder = (text) => matches(text, JWT, 'jwt', () => true)

/** Vendor-shaped credentials: the prefix is the evidence, so no entropy test. */
const SECRET_SHAPES: readonly RegExp[] = [
  /(?<![\w-])sk-[A-Za-z0-9_-]{20,}(?![\w-])/g, // OpenAI / Anthropic style
  /(?<![\w-])gh[pousr]_[A-Za-z0-9]{36,}(?![\w-])/g, // GitHub tokens
  /(?<![\w-])github_pat_[A-Za-z0-9_]{22,}(?![\w-])/g,
  /(?<![\w-])xox[abposr]-[A-Za-z0-9-]{10,}(?![\w-])/g, // Slack
  /(?<![\w-])(?:AKIA|ASIA)[A-Z0-9]{16}(?![\w-])/g, // AWS access key id
  /(?<![\w-])AIza[0-9A-Za-z_-]{35}(?![\w-])/g, // Google API key
  /(?<![\w-])[sr]k_(?:live|test)_[A-Za-z0-9]{16,}(?![\w-])/g, // Stripe
]

const HEX_TOKEN = /(?<![A-Za-z0-9])[0-9a-fA-F]{32,}(?![A-Za-z0-9])/g
const BASE64_TOKEN = /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{32,}={0,2}(?![A-Za-z0-9+/_=-])/g

/** Entropy floors, in bits per character. Random hex ≈ 3.7, random base64 ≈ 4.8. */
const HEX_ENTROPY_FLOOR = 3.0
const BASE64_ENTROPY_FLOOR = 4.3

function looksLikeBase64Secret(token: string): boolean {
  // Mixed case plus a digit rules out words, identifiers and slugs.
  if (!/[a-z]/.test(token) || !/[A-Z]/.test(token) || !/\d/.test(token)) return false
  // Paths and routes carry several slashes; real base64 rarely more than two.
  if ((token.match(/\//g) ?? []).length > 3) return false
  return shannonEntropy(token) >= BASE64_ENTROPY_FLOOR
}

const findSecret: Finder = (text) => [
  ...SECRET_SHAPES.flatMap((pattern) => matches(text, pattern, 'secret', () => true)),
  ...matches(text, HEX_TOKEN, 'secret', (m) => shannonEntropy(m) >= HEX_ENTROPY_FLOOR),
  ...matches(text, BASE64_TOKEN, 'secret', looksLikeBase64Secret),
]

const IPV4 =
  /(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\w]|\.\d)/g

/** Addresses that identify nothing: loopback, unspecified, broadcast. */
const BENIGN_IPV4 = new Set(['127.0.0.1', '0.0.0.0', '255.255.255.255'])

const findIpv4: Finder = (text) =>
  matches(text, IPV4, 'ipv4', (m) => !BENIGN_IPV4.has(m) && !m.startsWith('0.'))

/** Specific shapes outrank generic ones when two matches cover the same text. */
const PRIORITY: Readonly<Record<DetectionKind, number>> = {
  jwt: 0,
  secret: 1,
  card: 2,
  iban: 3,
  ssn: 4,
  email: 5,
  phone: 6,
  ipv4: 7,
  password: 8,
}

/**
 * Resolves overlaps: the longer match wins, ties go to the more specific kind.
 *
 * Needed because the detectors are independent — a card number also looks like
 * a long digit token, and a JWT contains base64 runs — and drawing two boxes
 * over one string is noise.
 */
function resolveOverlaps(found: readonly Detection[]): Detection[] {
  const ranked = [...found].sort(
    (a, b) => b.end - b.start - (a.end - a.start) || PRIORITY[a.kind] - PRIORITY[b.kind],
  )
  const kept: Detection[] = []
  for (const candidate of ranked) {
    if (!kept.some((k) => candidate.start < k.end && k.start < candidate.end)) kept.push(candidate)
  }
  return kept.sort((a, b) => a.start - b.start)
}

const FINDERS: readonly Finder[] = [
  findJwt,
  findSecret,
  findCard,
  findIban,
  findSsn,
  findEmail,
  findPhone,
  findIpv4,
]

/** Finds every sensitive span in `text`, non-overlapping and in order. */
export function detectSensitive(text: string): Detection[] {
  if (text.length < 6 || text.length > MAX_SCAN_LENGTH) return []
  return resolveOverlaps(FINDERS.flatMap((find) => find(text)))
}

import { describe, expect, test } from 'vitest'
import { detectSensitive, MAX_SCAN_LENGTH, type DetectionKind } from './detectors'

/**
 * Both halves of every detector: what it must catch, and — more important for
 * a feature whose failure mode is "the user stops reading the suggestions" —
 * what it must leave alone.
 */

/** The matched substrings and their kinds, so assertions read as text. */
function found(text: string): Array<[DetectionKind, string]> {
  return detectSensitive(text).map((d) => [d.kind, text.slice(d.start, d.end)])
}

describe('email', () => {
  test('finds an address inside a sentence', () => {
    expect(found('Contact jane.doe+tag@example.co.uk for access')).toEqual([
      ['email', 'jane.doe+tag@example.co.uk'],
    ])
  })

  test('does not mistake retina asset names for mailboxes', () => {
    expect(found('background: url(logo@2x.png)')).toEqual([])
  })

  test('needs a dotted domain with a real TLD', () => {
    expect(found('user@localhost and name@host')).toEqual([])
  })

  test('does not match an @-handle', () => {
    expect(found('follow @someone on the platform')).toEqual([])
  })
})

describe('phone', () => {
  test.each(['+1 415 555 2671', '+44 20 7946 0958', '+91 98765 43210', '+49 (30) 901820'])(
    'finds the international number %s',
    (number) => expect(found(`Call ${number} today`)).toEqual([['phone', number]]),
  )

  test.each(['(415) 555-2671', '415-555-2671', '415.555.2671', '1-415-555-2671'])(
    'finds the North American number %s',
    (number) => expect(found(`Call ${number} today`)).toEqual([['phone', number]]),
  )

  test('finds a national number with a trunk zero', () => {
    expect(found('Ring 020 7946 0958 please')).toEqual([['phone', '020 7946 0958']])
  })

  test.each([
    ['an ISO date', 'Created 2026-09-02 by admin'],
    ['a bare ten-digit order id', 'Order 4155552671 shipped'],
    ['a version string', 'Hotshot v1.2.3 build 4567'],
    ['a price', 'Total: $1,234,567.89'],
    ['a time range', 'Open 09:00-17:30 daily'],
  ])('leaves %s alone', (_label, text) => expect(found(text)).toEqual([]))
})

describe('payment cards', () => {
  test.each([
    ['Visa', '4111 1111 1111 1111'],
    ['Visa, dashes', '4111-1111-1111-1111'],
    ['Visa, unbroken', '4111111111111111'],
    ['Mastercard', '5500 0055 5555 5559'],
    ['Amex 4-6-5', '3782 822463 10005'],
  ])('finds a %s number', (_name, number) => {
    expect(found(`Card ${number} exp 12/30`)).toEqual([['card', number]])
  })

  test('rejects a 16-digit run that fails Luhn', () => {
    expect(found('Ref 4111 1111 1111 1112')).toEqual([])
  })

  test('rejects a Luhn-valid run that no card network issues', () => {
    // 1-prefixed: Luhn-valid by construction, but not a card prefix.
    expect(found('id 1000000000000008')).toEqual([])
  })

  test('rejects a repeated-digit run', () => {
    expect(found('0000000000000000 and 5555555555555555')).toEqual([])
  })

  test('rejects a millisecond timestamp', () => {
    expect(found('t=1700000000000')).toEqual([])
  })

  test('does not take a slice out of a longer number', () => {
    expect(found('41111111111111111111')).toEqual([])
  })
})

describe('IBAN', () => {
  test('finds a spaced IBAN', () => {
    expect(found('Pay to GB82 WEST 1234 5698 7654 32 now')).toEqual([
      ['iban', 'GB82 WEST 1234 5698 7654 32'],
    ])
  })

  test('finds a compact IBAN', () => {
    expect(found('IBAN: DE89370400440532013000')).toEqual([['iban', 'DE89370400440532013000']])
  })

  test('rejects a failed mod-97 check', () => {
    expect(found('GB83 WEST 1234 5698 7654 32')).toEqual([])
  })
})

describe('US SSN', () => {
  test('finds a hyphenated SSN', () => {
    expect(found('SSN 123-45-6789 on file')).toEqual([['ssn', '123-45-6789']])
  })

  test.each([
    ['area 000', '000-12-3456'],
    ['area 666', '666-12-3456'],
    ['area 9xx', '912-34-5678'],
    ['group 00', '123-00-6789'],
    ['serial 0000', '123-45-0000'],
  ])('rejects an unissued SSN (%s)', (_why, ssn) => {
    expect(found(`SSN ${ssn}`)).toEqual([])
  })

  test('rejects a mixed separator and a longer digit run', () => {
    expect(found('123-45 6789')).toEqual([])
    expect(found('1123-45-67890')).toEqual([])
  })
})

describe('JWT', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'

  test('finds a three-part token', () => {
    expect(found(`Authorization: Bearer ${jwt}`)).toEqual([['jwt', jwt]])
  })

  test('ignores two-part strings that merely start with eyJ', () => {
    expect(found('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0')).toEqual([])
  })
})

describe('API keys and tokens', () => {
  test.each([
    ['OpenAI-style', 'sk-' + 'a1B2c3D4e5F6g7H8i9J0k1L2'],
    ['Anthropic-style', 'sk-ant-api03-' + 'Zy9Xw8Vu7Ts6Rq5Po4Nm3L'],
    ['GitHub PAT', 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'],
    ['GitHub fine-grained', 'github_pat_' + '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz'],
    ['Slack bot', 'xoxb-' + '123456789012-1234567890123-AbCdEfGhIjKlMnOp'],
    ['AWS access key id', 'AKIA' + 'IOSFODNN7EXAMPLE'],
    ['Google API key', 'AIza' + 'SyA1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q'],
    ['Stripe live', 'sk_live_' + 'a1B2c3D4e5F6g7H8i9J0'],
  ])('finds a %s', (_name, key) => {
    expect(found(`export TOKEN=${key}`)).toEqual([['secret', key]])
  })

  test('finds long high-entropy hex', () => {
    const hex = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'
    expect(found(`sha256: ${hex}`)).toEqual([['secret', hex]])
  })

  test('finds high-entropy base64', () => {
    const b64 = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
    expect(found(`secret ${b64}`)).toEqual([['secret', b64]])
  })

  test.each([
    ['a short hex colour', 'color: #ff5a00'],
    ['a low-entropy hex run', '0'.repeat(40)],
    ['a short word after sk-', 'sk-short'],
    ['a long identifier', 'getUserSubscriptionPreferencesForOrganisationAdministrators'],
    ['a long all-lowercase slug', 'this-is-a-very-long-article-slug-about-screenshots-today'],
    ['a deep file path', 'src/components/annotate/Toolbar2/ColourPaletteSwatch/index'],
  ])('leaves %s alone', (_name, text) => expect(found(text)).toEqual([]))
})

describe('IPv4', () => {
  test('finds a private and a public address', () => {
    expect(found('db at 10.0.12.34 and 203.0.113.9')).toEqual([
      ['ipv4', '10.0.12.34'],
      ['ipv4', '203.0.113.9'],
    ])
  })

  test.each(['127.0.0.1', '0.0.0.0', '255.255.255.255'])(
    'ignores %s, which identifies nothing',
    (ip) => expect(found(`listening on ${ip}`)).toEqual([]),
  )

  test.each([
    ['an octet over 255', 'host 256.1.1.1 rejected'],
    ['a five-part number', 'build 1.2.3.4.5 released'],
    ['leading-zero octets', 'code 01.02.03.04'],
  ])('rejects %s', (_why, text) => expect(found(text)).toEqual([]))
})

describe('overlaps and limits', () => {
  test('a JWT is one suggestion, not a JWT plus its inner base64 runs', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
    expect(detectSensitive(jwt)).toHaveLength(1)
  })

  test('a card is not also reported as a phone number', () => {
    expect(found('4111 1111 1111 1111').map(([kind]) => kind)).toEqual(['card'])
  })

  test('results are in text order', () => {
    const offsets = detectSensitive('a@b.co then 10.0.0.1 then 123-45-6789').map((d) => d.start)
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets)
  })

  test('skips text too short to hold a match and text too long to scan cheaply', () => {
    expect(detectSensitive('a@b')).toEqual([])
    expect(detectSensitive('a@b.co ' + 'x'.repeat(MAX_SCAN_LENGTH))).toEqual([])
  })

  test('a pathological input finishes quickly', () => {
    const started = performance.now()
    detectSensitive('a'.repeat(5_000) + '@' + 'b.'.repeat(2_000))
    detectSensitive('1-'.repeat(5_000))
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

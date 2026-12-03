import { describe, expect, test } from 'vitest'
import { ibanValid, luhnValid, shannonEntropy } from './checksums'

describe('luhnValid', () => {
  test.each(['4111111111111111', '5500005555555559', '378282246310005', '6011111111111117'])(
    'accepts the published test number %s',
    (digits) => expect(luhnValid(digits)).toBe(true),
  )

  test('rejects a number with one digit changed', () => {
    expect(luhnValid('4111111111111112')).toBe(false)
  })

  test('rejects non-digits and the empty string', () => {
    expect(luhnValid('4111 1111 1111 1111')).toBe(false)
    expect(luhnValid('')).toBe(false)
  })
})

describe('ibanValid', () => {
  test.each([
    'GB82WEST12345698765432',
    'DE89370400440532013000',
    'FR1420041010050500013M02606',
    'NL91ABNA0417164300',
  ])('accepts the registry example %s', (iban) => expect(ibanValid(iban)).toBe(true))

  test('rejects a wrong check digit', () => {
    expect(ibanValid('GB83WEST12345698765432')).toBe(false)
  })

  test('rejects a valid-looking IBAN of the wrong length for its country', () => {
    expect(ibanValid('GB82WEST1234569876543')).toBe(false)
  })

  test('rejects an unknown country code even if the arithmetic works', () => {
    expect(ibanValid('ZZ82WEST12345698765432')).toBe(false)
  })

  test('rejects lowercase and malformed input', () => {
    expect(ibanValid('gb82west12345698765432')).toBe(false)
    expect(ibanValid('')).toBe(false)
  })
})

describe('shannonEntropy', () => {
  test('is zero for a repeated character and higher for varied text', () => {
    expect(shannonEntropy('aaaaaaaa')).toBe(0)
    expect(shannonEntropy('abcdefgh')).toBeCloseTo(3, 5)
    expect(shannonEntropy('')).toBe(0)
  })
})

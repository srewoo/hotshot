import { describe, expect, test } from 'vitest'
import { isSufficientText, orderFragments, type TextFragment } from './order-fragments'

/** Fragment at a position; 16px tall, as a line of body text. */
const at = (
  text: string,
  x: number,
  y: number,
  width = text.length * 8,
  leading: TextFragment['leading'] = 'space',
): TextFragment => ({ text, rect: { x, y, width, height: 16 }, leading })

describe('orderFragments', () => {
  test('orders by layout, not by the order the nodes were visited', () => {
    expect(
      orderFragments([at('world', 60, 0), at('second', 0, 20), at('hello', 0, 0)]),
    ).toBe('hello world\nsecond')
  })

  test('puts a flex row back into left-to-right order whatever the DOM said', () => {
    expect(orderFragments([at('C', 200, 0), at('A', 0, 0), at('B', 100, 0)])).toBe('A\tB\tC')
  })

  test('tolerates baseline jitter: a taller inline element stays on its line', () => {
    expect(
      orderFragments([
        at('plain', 0, 2),
        { text: 'BIG', rect: { x: 48, y: 0, width: 30, height: 24 }, leading: 'space' },
      ]),
    ).toBe('plain BIG')
  })

  test('glues adjacent nodes that touch, but separates ones with a word gap', () => {
    // <b>foo</b>bar — no gap, no space.
    expect(orderFragments([at('foo', 0, 0, 24, 'auto'), at('bar', 24, 0, 24, 'auto')])).toBe(
      'foobar',
    )
    // "foo " + <b>bar</b> — a space-width gap.
    expect(orderFragments([at('foo', 0, 0, 24, 'auto'), at('bar', 28, 0, 24, 'auto')])).toBe(
      'foo bar',
    )
  })

  test('a gap of a couple of line heights becomes a tab (table cell)', () => {
    expect(orderFragments([at('Name', 0, 0, 32), at('Qty', 200, 0, 24)])).toBe('Name\tQty')
  })

  test('a paragraph-sized vertical gap becomes a blank line', () => {
    expect(orderFragments([at('One', 0, 0), at('Two', 0, 16), at('Three', 0, 60)])).toBe(
      'One\nTwo\n\nThree',
    )
  })

  test('is empty for no fragments', () => {
    expect(orderFragments([])).toBe('')
  })
})

describe('isSufficientText', () => {
  test.each([
    ['', false],
    ['   \n', false],
    ['OK', false],
    ['—', false],
    ['Hello', true],
    ['a1b', true],
    ['日本語', true],
  ])('%j → %s', (text, expected) => expect(isSufficientText(text)).toBe(expected))
})

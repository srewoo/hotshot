import type { CssRect } from '../../shared/geometry/device-rect'
import type { Handle } from '../overlay/selection-rect'
import type { AnnotationCommand, AnnotationPoint } from './command-list'

/** The pointer gesture currently in flight on the canvas (see mark-editing). */
export type Gesture =
  | { readonly kind: 'idle' }
  | { readonly kind: 'draw' }
  | { readonly kind: 'move'; readonly from: AnnotationPoint; readonly original: AnnotationCommand }
  | {
      readonly kind: 'resize'
      readonly from: AnnotationPoint
      readonly original: AnnotationCommand
      readonly bounds: CssRect
      readonly handle: Handle
    }

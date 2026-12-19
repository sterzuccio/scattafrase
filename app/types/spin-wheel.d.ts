// Minimal typing of the `spin-wheel` API used by app/components/game/GameWheel.vue
// (the package ships no declarations). Only the wrapper imports the library.
declare module 'spin-wheel' {
  export type WheelItem = { label?: string; backgroundColor?: string; labelColor?: string; weight?: number }
  export class Wheel {
    constructor(container: HTMLElement, props?: Record<string, unknown>)
    items: WheelItem[]
    rotation: number
    onRest: ((event: unknown) => void) | null
    spinToItem(itemIndex: number, duration?: number, spinToCenter?: boolean, numberOfRevolutions?: number, direction?: number, easingFunction?: ((n: number) => number) | null): void
    remove(): void
  }
}

import { z } from 'zod'

/**
 * Bonus registry ("Registro bonus").
 *
 * Every bonus is a registered definition: the wheel content, the per-round
 * active set, the inventory, the role projections and the Host/Player UI all
 * read this registry instead of a fixed list. Adding a bonus means adding a
 * definition here, implementing its effect in the engine (`classic.ts`), an
 * optional config schema and its UI metadata; no database column per bonus
 * (`player_bonuses`, `round_active_bonuses`, `round_bonus_awards` store the id).
 */

/** Registry id format, mirrored by the generic CHECK of the bonus tables (migration 0005). */
export const BONUS_ID_PATTERN = /^[a-z][a-z0-9_]{0,31}$/
export const BonusIdSchema = z.string().regex(BONUS_ID_PATTERN)

/** Icon keys mapped to icons by the UI (`app/components/game/GameBonusIcon.vue`). */
export type BonusIcon = 'joker' | 'shield' | 'gift' | 'multiplier' | 'star'
/** Design-token tone used for the bonus accent. */
export type BonusTone = 'gold' | 'cyan' | 'violet' | 'warning' | 'success'

export type BonusDefinition = {
  id: string
  /** Display label (Italian UI). */
  displayName: string
  /** Short label for wheel sectors. */
  sectorLabel: string
  description: string
  visual: { icon: BonusIcon; tone: BonusTone }
  /** How the bonus is obtained: every built-in bonus comes from an admitted wheel sector (+1 per landing). */
  acquisition: 'wheel_sector'
  /** `automatic`: applied by the engine without confirmation; `player_choice`: the Player decides when. */
  usePolicy: 'automatic' | 'player_choice'
  /** Inventory lifetime: the whole game, no quantity limit. */
  inventoryPersistence: 'game'
  /** Optional per-bonus configuration (strict schema); none of the built-ins needs one. */
  configSchema?: z.ZodType
  /** A disabled definition is never offered nor drawn. */
  enabled: boolean
  /** Part of the default active set of a round when the chosen wheel contains it. */
  defaultActive: boolean
}

/** Built-in bonuses (`joker`, `shield`, `free_vowel`, `double`). */
export const BUILT_IN_BONUSES: readonly BonusDefinition[] = [
  {
    id: 'joker',
    displayName: 'Jolly',
    sectorLabel: 'Jolly',
    description: 'Scegli una tessera nascosta: si scopre con tutte le lettere uguali.',
    visual: { icon: 'joker', tone: 'gold' },
    acquisition: 'wheel_sector',
    usePolicy: 'player_choice',
    inventoryPersistence: 'game',
    enabled: true,
    defaultActive: true
  },
  {
    id: 'shield',
    displayName: 'Scudo',
    sectorLabel: 'Scudo',
    description: 'Protegge automaticamente da Bancarotta e Bancarotta totale.',
    visual: { icon: 'shield', tone: 'cyan' },
    acquisition: 'wheel_sector',
    usePolicy: 'automatic',
    inventoryPersistence: 'game',
    enabled: true,
    defaultActive: true
  },
  {
    id: 'free_vowel',
    displayName: 'Vocale gratis',
    sectorLabel: 'Vocale gratis',
    description: 'Compra una vocale senza pagarla.',
    visual: { icon: 'gift', tone: 'violet' },
    acquisition: 'wheel_sector',
    usePolicy: 'player_choice',
    inventoryPersistence: 'game',
    enabled: true,
    defaultActive: true
  },
  {
    id: 'double',
    displayName: 'Moltiplicatore x2',
    sectorLabel: 'x2',
    description: 'USA ORA prima di girare: la prossima consonante vale il doppio.',
    visual: { icon: 'multiplier', tone: 'warning' },
    acquisition: 'wheel_sector',
    usePolicy: 'player_choice',
    inventoryPersistence: 'game',
    enabled: true,
    defaultActive: true
  }
]

export type BonusRegistry = {
  readonly definitions: readonly BonusDefinition[]
  get(id: string): BonusDefinition | undefined
  /** Registered and enabled. */
  isActiveType(id: string): boolean
}

export function createBonusRegistry(definitions: readonly BonusDefinition[]): BonusRegistry {
  const byId = new Map<string, BonusDefinition>()
  for (const definition of definitions) {
    if (!BONUS_ID_PATTERN.test(definition.id)) throw new Error(`invalid bonus id "${definition.id}"`)
    if (byId.has(definition.id)) throw new Error(`duplicate bonus id "${definition.id}"`)
    byId.set(definition.id, definition)
  }
  return {
    definitions: [...definitions],
    get: (id) => byId.get(id),
    isActiveType: (id) => byId.get(id)?.enabled === true
  }
}

/** The registry used by the application. */
export const BONUS_REGISTRY: BonusRegistry = createBonusRegistry(BUILT_IN_BONUSES)

/** Bonus ids with an engine effect wired in the engine (shield: bankruptcies; free_vowel: vowels; joker: tile reveal; double: x2). */
export const BONUS = { joker: 'joker', shield: 'shield', freeVowel: 'free_vowel', double: 'double' } as const

/** Generic inventory: quantity per registered bonus id. */
export type BonusInventory = Readonly<Record<string, number>>

export function bonusQuantity(inventory: BonusInventory, id: string): number {
  return inventory[id] ?? 0
}

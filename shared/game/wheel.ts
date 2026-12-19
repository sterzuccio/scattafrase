import { randomInt, type RandomSource } from '../random.ts'
import { isCoreSegmentType, isMonetarySegmentType, type CoreSegmentType } from '../schemas/content.ts'
import { formatPoints } from './contract.ts'
import { BONUS_REGISTRY, type BonusRegistry } from './bonuses.ts'

/**
 * Authoritative wheel ("Ruota"). Pure rules:
 * the round's wheel snapshot, which concrete sectors the server may draw and
 * the deterministic draw with the injected RandomSource. The client never
 * sends a sector, a value or an outcome: it animates to the sector persisted
 * by the server.
 *
 * Eligibility per concrete sector instance:
 * - money, jackpot, bankruptcies, lose_turn: always eligible;
 * - bonus sector: eligible only if its type is active in the round AND this
 *   instance has not awarded its bonus yet in the round.
 * Inactive or consumed bonus sectors stay visible and are never converted
 * into another outcome: they are simply excluded from the draw.
 */

/** Wheel as snapshotted on the round (`rounds.wheel_json`). */
export type WheelSnapshot = {
  id: string
  name: string
  sectors: WheelSector[]
}

export type WheelSector = {
  /** Stable segment id from the wheel JSON (concrete instance id). */
  id: string
  /** Position on the wheel (clockwise from the pointer at index 0). */
  index: number
  /** Core sector type or registered bonus id. */
  type: string
  /** money/jackpot value; null otherwise. */
  value: number | null
}

export type SectorKind = CoreSegmentType | 'bonus'

export function sectorKind(sector: Pick<WheelSector, 'type'>): SectorKind {
  return isCoreSegmentType(sector.type) ? sector.type : 'bonus'
}

/** Wheel JSON (already validated by `WheelSchema`) → round snapshot. */
export function toWheelSnapshot(wheel: { id: string; name: string; segments: ReadonlyArray<{ id: string; type: string; value?: number | undefined }> }): WheelSnapshot {
  return {
    id: wheel.id,
    name: wheel.name,
    sectors: wheel.segments.map((segment, index) => ({
      id: segment.id,
      index,
      type: segment.type,
      value: isMonetarySegmentType(segment.type) ? (segment.value ?? 0) : null
    }))
  }
}

/** Distinct bonus types present on the wheel, in wheel order. */
export function wheelBonusTypes(wheel: WheelSnapshot): string[] {
  const types: string[] = []
  for (const sector of wheel.sectors) if (sectorKind(sector) === 'bonus' && !types.includes(sector.type)) types.push(sector.type)
  return types
}

/**
 * Default active bonus set of a round: the wheel's own
 * defaults if it ever declares any (no wheel does today), otherwise every
 * enabled bonus type present on the chosen wheel whose definition is active
 * by default.
 */
export function defaultActiveBonusTypes(wheel: WheelSnapshot, registry: BonusRegistry = BONUS_REGISTRY): string[] {
  return wheelBonusTypes(wheel).filter((type) => {
    const definition = registry.get(type)
    return definition?.enabled === true && definition.defaultActive
  })
}

export type SectorAvailability = { activeBonusTypes: readonly string[]; consumedSectorIds: readonly string[] }

export type SectorState = 'available' | 'inactive' | 'consumed'

/** Visible state of a concrete sector in the round. */
export function sectorState(sector: WheelSector, availability: SectorAvailability, registry: BonusRegistry = BONUS_REGISTRY): SectorState {
  if (sectorKind(sector) !== 'bonus') return 'available'
  if (!registry.isActiveType(sector.type) || !availability.activeBonusTypes.includes(sector.type)) return 'inactive'
  return availability.consumedSectorIds.includes(sector.id) ? 'consumed' : 'available'
}

/** Sectors the server may draw now. */
export function eligibleSectors(wheel: WheelSnapshot, availability: SectorAvailability, registry: BonusRegistry = BONUS_REGISTRY): WheelSector[] {
  return wheel.sectors.filter((sector) => sectorState(sector, availability, registry) === 'available')
}

/** Uniform draw among the eligible concrete sectors; null if none is eligible. */
export function drawSector(
  wheel: WheelSnapshot,
  availability: SectorAvailability,
  random: RandomSource,
  registry: BonusRegistry = BONUS_REGISTRY
): WheelSector | null {
  const eligible = eligibleSectors(wheel, availability, registry)
  if (eligible.length === 0) return null
  return eligible[randomInt(random, eligible.length)] ?? null
}

const CORE_LABELS: Record<CoreSegmentType, string> = {
  money: '',
  jackpot: 'Jackpot',
  bankrupt_round: 'Bancarotta',
  bankrupt_total: 'Bancarotta totale',
  lose_turn: 'Passa turno'
}

/** Sector label shown on the wheel and in feedback (`500`, `Jackpot`, `Bancarotta`, bonus label). */
export function sectorLabel(sector: Pick<WheelSector, 'type' | 'value'>, registry: BonusRegistry = BONUS_REGISTRY): string {
  if (sector.type === 'money') return formatPoints(sector.value ?? 0)
  if (isCoreSegmentType(sector.type)) return CORE_LABELS[sector.type]
  return registry.get(sector.type)?.sectorLabel ?? sector.type
}

<script setup lang="ts">
const { engineEventText, enginePhaseText } = useEngineText()
const { t } = useI18n()
import { Check, Eye, EyeOff, Flag, X } from '@lucide/vue'
import { BONUS_REGISTRY } from '#shared/game/bonuses'
import type { HostRoundView } from '#shared/game/contract'
import type { HostSend } from '../../composables/hostActions'

/**
 * Current round for the Host (concept "Host - Classic"): full solution (Host
 * only, always in the snapshot during the active round: the card can only be
 * hidden on this screen), the masked board as the Board shows it, current
 * turn, used letters and the confirmed "Termina manche".
 * Classic engine: engine status and last event (letters included),
 * spoken-answer judgement `CORRETTA` / `ERRATA` with the solution beside the
 * commands, confirmation of a Jolly tile number said aloud, the round's
 * locked active bonus set and the state of every bonus sector.
 * The Reveal Rounds, Flash / Flash Progressive and Timed panels;
 * the preview hides a flash at its server deadline, as the Board does.
 */
const props = defineProps<{ round: HostRoundView; send: HostSend; serverNow: number }>()
const revealRound = computed(() => (props.round.reveal ? (props.round as HostRoundView & { reveal: NonNullable<HostRoundView['reveal']> }) : null))
const flashRound = computed(() => (props.round.flash ? (props.round as HostRoundView & { flash: NonNullable<HostRoundView['flash']> }) : null))
const timedRound = computed(() => (props.round.timed ? (props.round as HostRoundView & { timed: NonNullable<HostRoundView['timed']> }) : null))
const clock = useServerClock(() => props.serverNow)
const previewPhrase = useFlashPhrase(() => props.round, clock.now)

const engine = computed(() => props.round.engine)
const phaseText = computed(() => (engine.value && props.round.status === 'active' ? enginePhaseText(engine.value, props.round.currentTurn?.username ?? null) : ''))
const lastEvent = computed(() => (engine.value?.lastEvent ? engineEventText(engine.value.lastEvent) : ''))
const bonusSectors = computed(() => props.round.wheel?.sectors.filter((sector) => sector.kind === 'bonus') ?? [])
const SECTOR_STATE = computed(() => ({ available: t('host.available'), inactive: t('host.inactive'), consumed: t('host.awarded') }))
const activeBonusNames = computed(() => (engine.value?.activeBonusTypes ?? []).map((type) => BONUS_REGISTRY.get(type) ? t('bonus.' + type) : type).join(', '))
const judging = ref(false)
async function judge(verdict: 'correct' | 'wrong'): Promise<void> {
  judging.value = true
  await props.send('solution:judge', { verdict }, verdict === 'correct' ? t('host.solved') : t('host.wrongPass'))
  judging.value = false
}

const solutionVisible = ref(true)
const endOpen = ref(false)
const roundLabel = computed(() => (props.round.plannedRounds ? `${t('host.round')} ${props.round.ordinal}/${props.round.plannedRounds}` : `${t('host.round')} ${props.round.ordinal}`))

async function endRound(): Promise<void> {
  endOpen.value = false
  await props.send('round:end', {}, t('host.roundFinished'))
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="round-title" data-testid="host-round" :data-round-status="round.status">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="round-title" class="sf-display text-2xl">{{ roundLabel }} · {{ $t('modes.' + round.mode) }}<PhraseLanguage :code="round.language" /></h2>
      <span v-if="round.status === 'ended'" class="rounded-full border border-sf-gold px-3 py-1 text-sm font-semibold text-sf-gold">{{ $t('host.ended') }}</span>
    </header>
    <p v-if="round.category" class="text-sm text-sf-text-secondary">{{ $t('host.category') }} <strong class="text-sf-text-primary" data-testid="host-category">{{ round.category }}</strong></p>

    <div class="sf-surface flex flex-col gap-2 border-sf-gold p-4" data-testid="host-solution-card">
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs font-semibold uppercase tracking-widest text-sf-gold">{{ $t('host.solution') }}</p>
        <UButton variant="ghost" color="neutral" size="sm" class="sf-touch-target shrink-0 whitespace-nowrap" :aria-pressed="!solutionVisible" @click="solutionVisible = !solutionVisible">
          <component :is="solutionVisible ? EyeOff : Eye" class="h-4 w-4" aria-hidden="true" />
          {{ solutionVisible ? $t('host.hide') : $t('host.show') }}
        </UButton>
      </div>
      <p v-if="solutionVisible" class="sf-display text-2xl tracking-wide" data-testid="host-solution">{{ round.solution }}</p>
      <p v-else class="text-sf-text-secondary">{{ $t('host.concealed') }}</p>
    </div>

    <div class="flex flex-col gap-2">
      <p class="text-xs font-semibold uppercase tracking-widest text-sf-text-secondary">{{ $t('host.preview') }}</p>
      <div class="host-board-preview" data-testid="host-board-preview">
        <GamePhraseBoard :phrase="previewPhrase ?? round.phrase" :numbered="engine?.phase === 'joker_select_tile' || round.reveal?.phase === 'between_cycles'" />
      </div>
      <p v-if="round.usedLetters.length > 0" class="text-sm text-sf-text-secondary">{{ $t('host.usedLetters') }} <strong class="text-sf-text-primary">{{ round.usedLetters.join(' ') }}</strong></p>
    </div>

    <p class="text-lg" data-testid="host-current-turn">
      <template v-if="round.currentTurn && round.flash">{{ $t('host.answering') }} <strong class="sf-display text-xl">{{ round.currentTurn.username }}</strong></template>
      <template v-else-if="round.currentTurn && round.timed">{{ $t('host.running') }} <strong class="sf-display text-xl">{{ round.currentTurn.username }}</strong></template>
      <template v-else-if="round.currentTurn">{{ $t('host.currentTurn') }} <strong class="sf-display text-xl">{{ round.currentTurn.username }}</strong></template>
      <template v-else-if="round.status === 'active' && round.reveal">{{ $t('host.noCycle') }}</template>
      <template v-else-if="round.status === 'active' && round.flash">{{ $t('host.buzz') }}</template>
      <template v-else-if="round.status === 'active'">{{ $t('host.unassigned') }}</template>
      <template v-else-if="round.winner">{{ $t('host.wins') }} <strong class="sf-display text-xl text-sf-gold" data-testid="host-winner">{{ round.winner.username }}</strong></template>
    </p>

    <HostRevealPanel v-if="revealRound && round.status === 'active'" :round="revealRound" :send="send" :server-now="serverNow" />
    <HostFlashPanel v-if="flashRound && round.status === 'active'" :round="flashRound" :send="send" :server-now="serverNow" />
    <HostTimedPanel v-if="timedRound" :round="timedRound" :send="send" :server-now="serverNow" />

    <template v-if="engine">
      <p v-if="phaseText" class="font-semibold text-sf-cyan" data-testid="host-engine-status" :data-phase="engine.phase">{{ phaseText }}</p>
      <p v-if="lastEvent" class="text-sm text-sf-text-secondary" data-testid="host-last-event">{{ $t('host.latest') }} {{ lastEvent }}</p>

      <!-- Spoken answer, judged by the Host with the solution beside the commands. -->
      <section v-if="engine.phase === 'awaiting_judgement'" class="sf-surface flex flex-col gap-3 border-sf-cyan p-4" aria-labelledby="judge-title" data-testid="host-judgement">
        <h3 id="judge-title" class="sf-display text-xl">{{ $t('host.answer') }} {{ round.currentTurn?.username }}</h3>
        <p class="text-sm text-sf-text-secondary">{{ $t('host.compare') }}</p>
        <p class="sf-display rounded-[var(--sf-radius-sm)] border border-sf-gold p-3 text-xl tracking-wide" data-testid="host-judgement-solution">{{ round.solution }}</p>
        <div class="grid grid-cols-2 gap-2">
          <UButton color="success" size="xl" class="sf-touch-target sf-display justify-center" :loading="judging" data-testid="host-judge-correct" @click="judge('correct')">
            <Check class="h-5 w-5" aria-hidden="true" /> {{ $t('host.correct') }}
          </UButton>
          <UButton color="error" size="xl" class="sf-touch-target sf-display justify-center" :loading="judging" data-testid="host-judge-wrong" @click="judge('wrong')">
            <X class="h-5 w-5" aria-hidden="true" /> {{ $t('host.wrong') }}
          </UButton>
        </div>
      </section>

      <!-- The Player may say the tile number aloud; the Host confirms it. -->
      <section v-if="engine.phase === 'joker_select_tile'" class="sf-surface flex flex-col gap-3 border-sf-gold p-4" aria-labelledby="joker-host-title" data-testid="host-joker">
        <h3 id="joker-host-title" class="sf-display text-xl text-sf-gold">{{ $t('host.jokerNumber') }}</h3>
        <p class="text-sm text-sf-text-secondary">{{ $t('host.confirmNumber') }} {{ round.currentTurn?.username }}.</p>
        <GameJokerPicker :phrase="round.phrase" :busy="false" :action-label="$t('host.confirmTile')" test-id="host-joker-picker" @select="(tile) => send('joker:confirm', { tile }, $t('host.jokerShown', { tile }))" />
      </section>

      <section class="flex flex-col gap-2" aria-labelledby="bonus-sectors-title" data-testid="host-bonus-sectors">
        <h3 id="bonus-sectors-title" class="text-xs font-semibold uppercase tracking-widest text-sf-text-secondary">
          {{ $t('host.bonuses') }}{{ round.wheel ? ` · ${round.wheel.name}` : '' }}
        </h3>
        <p class="text-sm" data-testid="host-active-bonuses">
          {{ $t('host.active') }}
          <strong>{{ activeBonusNames || $t('host.none') }}</strong>
        </p>
        <ul class="flex flex-col gap-1">
          <li
            v-for="sector in bonusSectors"
            :key="sector.index"
            class="flex items-center justify-between gap-2 rounded-[var(--sf-radius-sm)] bg-sf-surface-1 px-3 py-2 text-sm"
            data-testid="host-bonus-sector"
            :data-type="sector.type"
            :data-state="sector.state"
          >
            <span>{{ sector.type !== 'double' && BONUS_REGISTRY.get(sector.type) ? $t('bonus.' + sector.type) : sector.label }}</span>
            <span :class="sector.state === 'available' ? 'text-sf-success' : 'text-sf-text-secondary'">{{ SECTOR_STATE[sector.state] }}</span>
          </li>
        </ul>
        <p v-if="round.mode === 'hidden_used_letters'" class="text-xs text-sf-text-secondary" data-testid="host-duplicate-rule">
          {{ $t('host.duplicate') }} {{ engine.duplicateRule === 'avviso' ? $t('host.warning') : $t('host.lose') }}
        </p>
      </section>
    </template>

    <UButton v-if="round.status === 'active'" variant="soft" color="error" class="sf-touch-target justify-center" data-testid="host-end-round" @click="endOpen = true">
      <Flag class="h-4 w-4" aria-hidden="true" /> {{ $t('host.endRound') }}
    </UButton>

    <UModal v-model:open="endOpen" :title="$t('host.endConfirm')" :description="$t('host.endHelp')">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="sf-touch-target" @click="endOpen = false">{{ $t('host.cancel') }}</UButton>
          <UButton color="error" class="sf-touch-target" data-testid="host-confirm-end-round" @click="endRound">{{ $t('host.end') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>

<style scoped>
.host-board-preview {
  container-type: size;
  width: 100%;
  aspect-ratio: 2.4;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-background);
  padding: var(--sf-space-sm);
}
</style>

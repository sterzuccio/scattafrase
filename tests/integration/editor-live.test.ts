import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BoardGameSnapshot, HostGameSnapshot } from '../../shared/game/contract'
import type { HostLobbySnapshot } from '../../shared/lobby/contract'
import { createSeededRandom } from '../../shared/random'
import { useTempDirs } from '../support/temp-dir'
import { connectClient, createGame, joinGame, lastSnapshot, sendIntent, waitFor, type AnySnapshot, type LobbyTestServer } from '../support/lobby-server'
import { createPhrase, draftOf, findPhrase, getContent, phraseDraft, post, readData, startEditorServer } from '../support/editor'

/**
 * Live application and privacy: edits apply to future
 * draws at once, an already started manche keeps its own copy of phrase,
 * hints and wheel, deleted content is never drawn again, and no editor
 * content reaches the Board or the Players.
 */

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

const CONFIG = { mode: 'classic', language: 'zz', difficulty: 'live', tag: null, allowRepeat: false, plannedRounds: null }

async function setup() {
  const dataDir = temp.create()
  const server = await startEditorServer(dataDir, { random: createSeededRandom(3) })
  servers.push(server)
  const game = await createGame(server)
  const player = await joinGame(server, game.code, 'Mario')
  const host = await connectClient(server, { auth: { view: 'host' }, cookie: game.hostCookie })
  const board = await connectClient(server, { auth: { view: 'board', code: game.code } })
  const phone = await connectClient(server, { auth: { view: 'player' }, cookie: player.playerCookie })
  return { server, dataDir, game, host, board, phone }
}

const hostGame = (snapshots: AnySnapshot[]) => lastSnapshot<HostGameSnapshot>(snapshots)

describe('live application of edits', () => {
  it('future draws see edits at once; the running manche keeps its copy; deleted phrases are never drawn', async () => {
    const ctx = await setup()
    const created = await createPhrase(ctx.server, 'zz', 'live', phraseDraft({ text: 'Uno due tre', tags: ['numeri'], hints: [{ id: null, text: 'Si conta.', enabled: true }] }))
    // The Host catalog summary (counts and tags, never texts) follows the change without a reload.
    await waitFor(() => lastSnapshot<HostLobbySnapshot>(ctx.host.snapshots).catalog.sources.some((source) => source.language === 'zz'))

    expect(await sendIntent(ctx.host, 'game:start', CONFIG)).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.solution === 'UNO DUE TRE')
    await waitFor(() => lastSnapshot<BoardGameSnapshot>(ctx.board.snapshots).round?.phrase !== undefined)
    const boardBefore = lastSnapshot<BoardGameSnapshot>(ctx.board.snapshots).round?.phrase

    // Edit the phrase in play: the manche keeps its text and hints; the catalog has the new version.
    const entry = findPhrase(await getContent(ctx.server), created.id)!
    const edited = await post(ctx.server, 'phrases/update', {
      id: created.id,
      revision: entry.revision,
      language: 'zz',
      difficulty: 'live',
      targetRevision: null,
      phrase: { ...draftOf(entry.phrase), text: 'Quattro cinque', hints: [] }
    })
    expect(edited.status).toBe(200)
    expect(ctx.server.runtime.lobby.catalog.byId(created.id)?.text).toBe('QUATTRO CINQUE')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const round = hostGame(ctx.host.snapshots).round
    expect(round?.solution).toBe('UNO DUE TRE')
    expect(round?.hints.map((hint) => hint.text)).toEqual(['Si conta.'])
    expect(lastSnapshot<BoardGameSnapshot>(ctx.board.snapshots).round?.phrase).toEqual(boardBefore)

    // Delete it while in play: the manche stays valid and can be ended; it is never drawn again.
    const again = findPhrase(edited.body.content, created.id)!
    expect((await post(ctx.server, 'phrases/delete', { id: created.id, revision: again.revision, confirm: true })).status).toBe(200)
    await waitFor(() => hostGame(ctx.host.snapshots).round !== null && !hostGame(ctx.host.snapshots).roundUnavailable)
    expect(hostGame(ctx.host.snapshots).round?.solution).toBe('UNO DUE TRE')
    expect(await sendIntent(ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'round:start', CONFIG)).toMatchObject({ ok: false, code: 'NO_PHRASES' })

    // A new phrase never takes the deleted id (retired, and used by this game).
    const next = await createPhrase(ctx.server, 'zz', 'live', phraseDraft({ text: 'Sei sette' }))
    expect(next.id).toBe('zz-live-000002')
    expect(await sendIntent(ctx.host, 'round:start', CONFIG)).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.solution === 'SEI SETTE')

    // Privacy: no editor text ever reached the Board or the Player; the Host only saw the phrases in play.
    const board = JSON.stringify(ctx.board.snapshots)
    const phone = JSON.stringify(ctx.phone.snapshots)
    for (const text of ['QUATTRO', 'Quattro', 'Si conta', 'SEI SETTE', 'UNO DUE TRE']) {
      expect(board).not.toContain(text)
      expect(phone).not.toContain(text)
    }
    expect(JSON.stringify(ctx.host.snapshots)).not.toContain('QUATTRO')
    const logged = JSON.stringify(ctx.server.logs)
    for (const text of ['Quattro', 'Uno due tre', 'Si conta']) expect(logged).not.toContain(text)
  })

  it('never reuses an id that only the game history knows (file edited by hand)', async () => {
    const ctx = await setup()
    const created = await createPhrase(ctx.server, 'zz', 'live', phraseDraft({ text: 'Fatto a mano' }))
    expect(await sendIntent(ctx.host, 'game:start', CONFIG)).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.phraseId === created.id)
    // The owner removes the phrase by hand: the editor metadata never retired it.
    writeFileSync(join(ctx.dataDir, 'phrases', 'zz', 'live.json'), '[]\n')
    // creating a personal phrase no longer writes the metadata (nothing is copied, nothing retired).
    expect(existsSync(join(ctx.dataDir, '.editor/meta.json'))).toBe(false)
    const next = await createPhrase(ctx.server, 'zz', 'live', phraseDraft({ text: 'Nuova' }))
    expect(next.id).toBe('zz-live-000002')
  })

  it('a running manche keeps its wheel when the wheel is edited or deleted', async () => {
    const ctx = await setup()
    await createPhrase(ctx.server, 'zz', 'live', phraseDraft({ text: 'Ruota in gioco' }))
    const wheel = { name: 'Serata', segments: [{ id: null, type: 'money', value: 700 }, { id: null, type: 'lose_turn', value: null }] }
    expect((await post(ctx.server, 'wheels/create', { id: 'serata', wheel })).status).toBe(200)
    expect(await sendIntent(ctx.host, 'game:start', { ...CONFIG, wheelId: 'serata' })).toMatchObject({ ok: true })
    await waitFor(() => hostGame(ctx.host.snapshots).round?.wheel?.id === 'serata')
    const before = hostGame(ctx.host.snapshots).round?.wheel?.sectors

    const view = await getContent(ctx.server)
    const serata = view.wheels.items.find((item) => item.id === 'serata')!
    const updated = await post(ctx.server, 'wheels/update', { id: 'serata', revision: serata.revision, wheel: { name: 'Serata 2', segments: [{ id: 's1', type: 'money', value: 9000 }] } })
    expect(updated.status).toBe(200)
    const deleted = await post(ctx.server, 'wheels/delete', { id: 'serata', revision: updated.body.content.wheels.items.find((item) => item.id === 'serata')!.revision, confirm: true })
    expect(deleted.status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(hostGame(ctx.host.snapshots).round?.wheel?.sectors).toEqual(before)
    expect(await sendIntent(ctx.host, 'round:end', {})).toMatchObject({ ok: true })
    expect(await sendIntent(ctx.host, 'round:start', { ...CONFIG, allowRepeat: true, wheelId: 'serata' })).toMatchObject({ ok: false, code: 'WHEEL_NOT_FOUND' })
  })
})

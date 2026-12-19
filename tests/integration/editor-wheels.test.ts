import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EditorContentView, EditorWheel, WheelDraft } from '../../shared/content/editor'
import { useTempDirs } from '../support/temp-dir'
import type { LobbyTestServer } from '../support/lobby-server'
import { getContent, post, readData, readExample, startEditorServer } from '../support/editor'

const temp = useTempDirs()
const servers: LobbyTestServer[] = []

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

async function start(dataDir = temp.create()): Promise<{ server: LobbyTestServer; dataDir: string }> {
  const server = await startEditorServer(dataDir)
  servers.push(server)
  return { server, dataDir }
}

const wheelOf = (view: EditorContentView, id: string): EditorWheel | undefined => view.wheels.items.find((wheel) => wheel.id === id)
const draftOf = (wheel: EditorWheel): WheelDraft => ({ name: wheel.name, segments: wheel.segments.map((segment) => ({ ...segment })) })
const party: WheelDraft = {
  name: 'Serata',
  segments: [
    { id: null, type: 'money', value: 1000 },
    { id: null, type: 'bankrupt_total', value: null },
    { id: null, type: 'jackpot', value: 5000 },
    { id: null, type: 'shield', value: null }
  ]
}

function seedWheels(dataDir: string, ids: string[]): void {
  mkdirSync(join(dataDir, 'wheels'), { recursive: true })
  for (const id of ids) writeFileSync(join(dataDir, 'wheels', `${id}.json`), JSON.stringify({ id, name: id, segments: [{ id: 's1', type: 'money', value: 100 }] }))
}

describe('wheel editor', () => {
  it('creates a wheel after copying the example wheel unchanged; server segment ids', async () => {
    const { server, dataDir } = await start()
    expect((await getContent(server)).wheels).toMatchObject({ origin: 'examples', managed: false, items: [{ id: 'standard', isStandard: true, deletable: false }, { id: 'standard8', isStandard: false, deletable: true }] })
    const created = await post(server, 'wheels/create', { id: 'serata', wheel: party })
    expect(created.status).toBe(200)
    expect(readData(dataDir, 'wheels/standard.json')).toBe(readExample('wheels/standard.json'))
    expect(wheelOf(created.body.content, 'serata')?.segments).toEqual([
      { id: 's1', type: 'money', value: 1000 },
      { id: 's2', type: 'bankrupt_total', value: null },
      { id: 's3', type: 'jackpot', value: 5000 },
      { id: 's4', type: 'shield', value: null }
    ])
    expect(created.body.content.wheels).toMatchObject({ origin: 'data', managed: true })
    expect(server.runtime.lobby.wheels.byId('serata')?.sectors.map((sector) => sector.type)).toEqual(['money', 'bankrupt_total', 'jackpot', 'shield'])
    expect(server.runtime.lobby.wheels.wheels[0]?.id).toBe('standard')
    expect(wheelOf(created.body.content, 'serata')?.deletable).toBe(true)
  })

  it('edits name and segments keeping existing ids; new segments get fresh ids', async () => {
    const { server } = await start()
    const created = await post(server, 'wheels/create', { id: 'serata', wheel: party })
    const wheel = wheelOf(created.body.content, 'serata')!
    const draft = draftOf(wheel)
    draft.name = 'Serata finale'
    draft.segments = [draft.segments[2]!, draft.segments[0]!, { id: null, type: 'lose_turn', value: null }]
    const updated = await post(server, 'wheels/update', { id: 'serata', revision: wheel.revision, wheel: draft })
    expect(updated.status).toBe(200)
    expect(wheelOf(updated.body.content, 'serata')).toMatchObject({ name: 'Serata finale', segments: [{ id: 's3' }, { id: 's1' }, { id: 's5', type: 'lose_turn' }] })
    expect(server.runtime.lobby.wheels.byId('serata')?.name).toBe('Serata finale')
    // The standard wheel can be edited too (its composition is user content).
    const standard = wheelOf(updated.body.content, 'standard')!
    const renamed = await post(server, 'wheels/update', { id: 'standard', revision: standard.revision, wheel: { ...draftOf(standard), name: 'Ruota della casa' } })
    expect(wheelOf(renamed.body.content, 'standard')?.name).toBe('Ruota della casa')
  })

  it('validates wheels and refuses unknown segment ids, bad ids and taken ids', async () => {
    const { server } = await start()
    const issuePaths = async (body: unknown) => {
      const result = await post(server, 'wheels/create', body)
      expect(result.status).toBe(422)
      return ((result.body as unknown as { error: { issues: Array<{ path: string }> } }).error.issues ?? []).map((issue) => issue.path)
    }
    expect(await issuePaths({ id: 'x', wheel: { name: 'X', segments: [{ id: null, type: 'bankrupt', value: null }] } })).toContain('segments[0].type')
    expect(await issuePaths({ id: 'x', wheel: { name: 'X', segments: [{ id: null, type: 'money', value: null }] } })).toEqual(['segments[0].value'])
    expect(await issuePaths({ id: 'x', wheel: { name: 'X', segments: [{ id: null, type: 'joker', value: null }] } })).toEqual(['segments'])
    expect(await issuePaths({ id: 'Bad Id', wheel: party })).toEqual(['id'])
    expect(await issuePaths({ id: 'x', wheel: { ...party, segments: [{ id: 's1', type: 'money', value: 1 }] } })).toEqual(['segments'])
    expect(await post(server, 'wheels/create', { id: 'standard', wheel: party })).toMatchObject({ status: 409, body: { error: { code: 'ID_TAKEN' } } })
    const created = await post(server, 'wheels/create', { id: 'serata', wheel: party })
    const wheel = wheelOf(created.body.content, 'serata')!
    const unknown = await post(server, 'wheels/update', { id: 'serata', revision: wheel.revision, wheel: { ...draftOf(wheel), segments: [{ id: 's99', type: 'money', value: 1 }] } })
    expect(unknown).toMatchObject({ status: 422 })
    const stale = await post(server, 'wheels/update', { id: 'serata', revision: 'old-revision', wheel: draftOf(wheel) })
    expect(stale).toMatchObject({ status: 409, body: { error: { code: 'STALE_REVISION' } } })
  })
})

describe('wheel deletion', () => {
  it('protects the standard wheel, deletes another with confirmation and retires its id', async () => {
    const { server, dataDir } = await start()
    const created = await post(server, 'wheels/create', { id: 'serata', wheel: party })
    const standard = wheelOf(created.body.content, 'standard')!
    expect(await post(server, 'wheels/delete', { id: 'standard', revision: standard.revision, confirm: true })).toMatchObject({
      status: 409,
      body: { error: { code: 'PROTECTED_WHEEL', message: 'La ruota standard non si può eliminare.' } }
    })
    const serata = wheelOf(created.body.content, 'serata')!
    expect(await post(server, 'wheels/delete', { id: 'serata', revision: serata.revision })).toMatchObject({ status: 400, body: { error: { code: 'CONFIRMATION_REQUIRED' } } })
    const deleted = await post(server, 'wheels/delete', { id: 'serata', revision: serata.revision, confirm: true })
    expect(deleted.status).toBe(200)
    expect(wheelOf(deleted.body.content, 'serata')).toBeUndefined()
    expect(server.runtime.lobby.wheels.byId('serata')).toBeUndefined()
    expect(JSON.parse(readData(dataDir, '.editor/meta.json')).retired.wheels).toEqual(['serata'])
    expect(await post(server, 'wheels/create', { id: 'serata', wheel: party })).toMatchObject({ status: 409, body: { error: { code: 'ID_RETIRED' } } })
  })

  it('never deletes the last usable wheel', async () => {
    const dataDir = temp.create()
    seedWheels(dataDir, ['alfa', 'beta'])
    const { server } = await start(dataDir)
    const view = await getContent(server)
    expect(view.wheels.items.map((wheel) => [wheel.id, wheel.deletable])).toEqual([
      ['alfa', true],
      ['beta', true]
    ])
    const deleted = await post(server, 'wheels/delete', { id: 'beta', revision: wheelOf(view, 'beta')!.revision, confirm: true })
    expect(deleted.status).toBe(200)
    expect(wheelOf(deleted.body.content, 'alfa')?.deletable).toBe(false)
    expect(await post(server, 'wheels/delete', { id: 'alfa', revision: wheelOf(deleted.body.content, 'alfa')!.revision, confirm: true })).toMatchObject({
      status: 409,
      body: { error: { code: 'PROTECTED_WHEEL', message: "È l'ultima ruota utilizzabile: non si può eliminare." } }
    })
    expect(server.runtime.lobby.wheels.wheels.map((wheel) => wheel.id)).toEqual(['alfa'])
  })
})

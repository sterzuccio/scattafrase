import type { EditorContentView, EditorPhraseFile, EditorWheel } from '../../../shared/content/editor.ts'
import { EDITOR_META_FILE } from './meta.ts'
import { phraseProblems, wheelProblems } from './store.ts'
import type { Snapshot } from './working.ts'
import { DEFAULT_WHEEL_ID } from './wheels.ts'

/**
 * The editor view: what the game uses today, every record of the
 * editable files with what the game would skip, revisions, and the files
 * that cannot be read (name and reason only). Sent only to an authorized
 * editor request, never to the Board, a Player or the Host game views.
 */
export function buildEditorView(snapshot: Snapshot): EditorContentView {
  const issues: EditorContentView['issues'] = []
  const label = (origin: string, path: string) => `${origin === 'examples' ? 'examples' : 'data'}/${path}`
  if (snapshot.metaError) issues.push({ file: `data/${EDITOR_META_FILE}`, message: snapshot.metaError })
  if (snapshot.pending) issues.push({ file: 'data/.editor/journal.json', message: 'salvataggio interrotto: riavvia il server per completarlo' })
  if (!snapshot.dataDir) issues.push({ file: 'data', message: 'directory dati non configurata' })

  const problems = phraseProblems(snapshot.phrases.files)
  const files: EditorPhraseFile[] = []
  for (const file of snapshot.phrases.files) {
    if (!file.phrases) {
      issues.push({ file: label(snapshot.phrases.origin, file.path), message: file.error ?? 'file non valido' })
      continue
    }
    files.push({
      key: file.key,
      language: file.language,
      difficulty: file.difficulty,
      revision: file.revision,
      phrases: file.phrases.map((phrase, index) => ({ ...phrase, tags: [...phrase.tags], hints: phrase.hints.map((hint) => ({ ...hint })), problems: problems.get(`${file.key}#${index}`) ?? [] }))
    })
  }

  const usable = new Set<string>()
  for (const file of snapshot.wheels.files) if (file.wheel) usable.add(file.id)
  const items: EditorWheel[] = []
  for (const file of snapshot.wheels.files) {
    if (!file.wheel) {
      issues.push({ file: label(snapshot.wheels.origin, file.path), message: file.error ?? 'file non valido' })
      continue
    }
    const isStandard = file.id === DEFAULT_WHEEL_ID
    items.push({
      id: file.id,
      name: file.wheel.name,
      revision: file.revision,
      segments: file.wheel.segments.map((segment) => ({ id: segment.id, type: segment.type, value: segment.value ?? null })),
      isStandard,
      deletable: !isStandard && usable.size > 1,
      problems: wheelProblems(file.wheel)
    })
  }
  items.sort((a, b) => (a.isStandard ? -1 : b.isStandard ? 1 : a.id.localeCompare(b.id)))

  // While the examples are shown, unreadable data files of that kind are still reported (they will stay untouched).
  if (snapshot.phrases.origin === 'examples') for (const file of snapshot.data.phraseFiles) if (!file.phrases) issues.push({ file: `data/${file.path}`, message: file.error ?? 'file non valido' })
  if (snapshot.wheels.origin === 'examples') for (const file of snapshot.data.wheelFiles) if (!file.wheel) issues.push({ file: `data/${file.path}`, message: file.error ?? 'file non valido' })

  return {
    revision: snapshot.revision,
    phrases: { origin: snapshot.phrases.origin, managed: snapshot.phrases.managed, files },
    wheels: { origin: snapshot.wheels.origin, managed: snapshot.wheels.managed, items },
    issues
  }
}

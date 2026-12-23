import type { EditorResult } from './contentEditor'

/** Editor API errors have stable codes. Older field diagnostics only carry a path and an Italian message. */
export function useEditorMessages() {
  const { t, locale } = useI18n()
  function editorError(result: Extract<EditorResult<unknown>, { ok: false }>): string {
    if (locale.value === 'it') return result.message
    if (result.message.startsWith('Un salvataggio interrotto')) return t('editor.interrupted')
    if (result.message.startsWith('Server non raggiungibile')) return t('editor.offline')
    if (result.code === 'RATE_LIMITED' && result.retryAfterSeconds) return t('editor.RATE_LIMITED_WAIT', result.retryAfterSeconds)
    // The chunked import names its limit in the message (MB); the single-request import sends `limitBytes`.
    if (result.code === 'IMPORT_TOO_LARGE') return t('editor.IMPORT_TOO_LARGE', { n: result.limitBytes ? Math.round(result.limitBytes / (1024 * 1024)) : Number(result.message.match(/(\d+) MB/)?.[1] ?? 4) })
    if (result.code === 'PAYLOAD_TOO_LARGE') return t('editor.PAYLOAD_TOO_LARGE', { n: Math.round((result.limitBytes ?? 64 * 1024) / 1024) })
    return t('editor.' + result.code)
  }
  function detail(message: string): string {
    if (locale.value === 'it') return message
    const twin = message.match(/^Esiste già una frase con lo stesso testo \((.+)\)\.$/)
    if (twin) return t('editor.twin', { id: twin[1] })
    const limit = message.match(/al massimo (\d+)( caratteri)?/i)
    if (limit && !/tabellone|minuscole/.test(message)) return t(limit[2] ? 'editor.characters' : 'editor.limit', { n: limit[1] })
    const amount = message.match(/importo intero da 0 a ([\d.]+)/)
    if (amount) return t('editor.value', { n: amount[1]?.replaceAll('.', '') })
    const key = FIELD_MESSAGES.find(([pattern]) => pattern.test(message))?.[1]
    return t('editor.' + (key ?? 'invalidField'))
  }
  return { editorError, detail }
}

const FIELD_MESSAGES: [RegExp, string][] = [
  [/file è interrotto/i, 'importTruncated'],
  [/annidamento oltre/i, 'importNesting'],
  [/troppo lungo nel file/i, 'importValueTooLong'],
  [/^JSON non valido/i, 'importJsonInvalid'],
  [/solo contenuti in italiano/i, 'juniorItalianOnly'],
  [/campo obbligatorio/i, 'required'],
  [/tabellone/i, 'tooLong'],
  [/almeno una lettera/i, 'needLetter'],
  [/almeno un tag/i, 'needTag'],
  [/almeno un settore/i, 'needSector'],
  [/questo tipo non ha un importo/i, 'noAmount'],
  [/tipo .*sconosciuto/i, 'unknownType'],
  [/ripetut|duplicat|già usato|già presente/i, 'duplicate'],
  [/ritirat/i, 'ID_RETIRED'],
  [/non contiene frasi/i, 'empty'],
  [/non leggibile|non è leggibile|illeggibile|non valido.*json/i, 'FILE_INVALID'],
  [/formato o versione|file non riconosciuto/i, 'IMPORT_UNSUPPORTED'],
  [/minuscole|lingua non valida|difficoltà non valida/i, 'idRule'],
  [/ricarica/i, 'NOT_FOUND'],
  [/caratteri non ammessi/i, 'invalidChars']
]

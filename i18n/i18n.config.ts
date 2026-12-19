import boardView from '../app/i18n/boardView.json'
import bonus from '../app/i18n/bonus.json'
import editor from '../app/i18n/editor.json'
import errors from '../app/i18n/errors.json'
import home from '../app/i18n/home.json'
import host from '../app/i18n/host.json'
import modes from '../app/i18n/modes.json'
import player from '../app/i18n/player.json'
import setup from '../app/i18n/setup.json'

// The same local files are included in dev, SSR and the offline source package.
// Row order and parameters are checked by tests/unit/i18n.test.ts.
const resources: Record<string, Record<string, string[]>> = { boardView, bonus, editor, errors, home, host, modes, player, setup }

function messagesAt(index: number) {
  const messages: Record<string, string | Record<string, string>> = {}
  for (const [area, rows] of Object.entries(resources)) {
    const entries = Object.fromEntries(Object.entries(rows).map(([key, row]) => [key, row[index]!]))
    if (area === 'home') Object.assign(messages, entries)
    else messages[area] = entries
  }
  return messages
}

export default defineI18nConfig(() => ({
  fallbackLocale: 'it',
  messages: { it: messagesAt(0), en: messagesAt(1), fr: messagesAt(2), es: messagesAt(3), de: messagesAt(4) }
}))

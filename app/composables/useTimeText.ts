import { makeTimeText } from './timeModes'

export function useTimeText() {
  const { t } = useI18n()
  return makeTimeText((key, params) => t('boardView.' + key, params ?? {}), useGameLocale().formatPoints)
}

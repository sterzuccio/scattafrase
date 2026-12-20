import { z } from 'zod'

/**
 * Adapter for the design tokens (`shared/design-tokens.json`).
 * Tokens become CSS custom properties (`--sf-<group>-<name>`) generated at
 * build time, so the UI never carries hand-copied values that could drift.
 */

const safeCssValue = z
  .string()
  .min(1)
  .regex(/^[^;{}<>\r\n]+$/, 'must be a plain CSS value')

const token = (value: z.ZodString) => z.strictObject({ value })

const group = (value: z.ZodString) => z.record(z.string().regex(/^[a-zA-Z0-9]+$/, 'token names must be alphanumeric'), token(value))

export const DesignTokensSchema = z.strictObject({
  $schema: z.string().optional(),
  color: group(safeCssValue.regex(/^#[0-9a-fA-F]{6}$/, 'colors must be #RRGGBB')),
  font: group(safeCssValue),
  radius: group(safeCssValue.regex(/^\d+(\.\d+)?px$/, 'radius must be in px')),
  spacing: group(safeCssValue.regex(/^\d+(\.\d+)?px$/, 'spacing must be in px')),
  motion: group(safeCssValue.regex(/^\d+ms$/, 'motion must be in ms'))
})

export type DesignTokens = z.infer<typeof DesignTokensSchema>

const GROUP_PREFIX: Record<Exclude<keyof DesignTokens, '$schema'>, string> = {
  color: 'color',
  font: 'font',
  radius: 'radius',
  spacing: 'space',
  motion: 'motion'
}

export function parseDesignTokens(input: unknown): DesignTokens {
  const result = DesignTokensSchema.safeParse(input)
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    throw new Error(`Invalid design tokens: ${details}`)
  }
  return result.data
}

/** `textPrimary` -> `text-primary`, `2xl` -> `2xl`. */
function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

export function designTokenVariables(tokens: DesignTokens): Array<[name: string, value: string]> {
  const variables: Array<[string, string]> = []
  for (const [groupName, prefix] of Object.entries(GROUP_PREFIX) as Array<[keyof typeof GROUP_PREFIX, string]>) {
    for (const [name, entry] of Object.entries(tokens[groupName])) {
      variables.push([`--sf-${prefix}-${kebab(name)}`, entry.value])
    }
  }
  return variables
}

export function designTokensToCss(tokens: DesignTokens): string {
  const lines = designTokenVariables(tokens).map(([name, value]) => `  ${name}: ${value};`)
  return `/* Generated from shared/design-tokens.json. Do not edit. */\n:root {\n${lines.join('\n')}\n}\n`
}

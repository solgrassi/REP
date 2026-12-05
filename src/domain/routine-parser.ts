// Parses plain text into ordered exercise name blocks without persistence side effects.
import { normalizeText } from '../security/input-validation.ts'

// Splits blocks on one or more blank lines and normalizes each non-empty line as an exercise name.
export function parseRoutineText(input: string): string[][] {
  const blocks: string[][] = []
  let current: string[] = []

  for (const line of input.split(/\r?\n/)) {
    const exercise = normalizeText(line, 100)
    if (!exercise) {
      if (current.length > 0) {
        blocks.push(current)
        current = []
      }
    } else {
      current.push(exercise)
    }
  }

  if (current.length > 0) blocks.push(current)
  if (blocks.length === 0) throw new Error('Ingresá al menos un ejercicio.')
  return blocks
}

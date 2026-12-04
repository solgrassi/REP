// Normalizes user-entered text and enforces domain-level numeric limits.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

export function normalizeText(value: string, maxLength: number): string {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError('The maximum text length must be a positive integer.')
  }

  return value.replace(CONTROL_CHARACTERS, '').trim().slice(0, maxLength)
}

export function requireText(value: string, maxLength: number, fieldName: string): string {
  const normalized = normalizeText(value, maxLength)
  if (normalized.length === 0) throw new Error(`${fieldName} cannot be empty.`)
  return normalized
}

export function validateWeight(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 10_000) {
    throw new RangeError('Weight must be a finite number between 0 and 10000.')
  }
  return value
}

export function validateRepetitions(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 10_000) {
    throw new RangeError('Repetitions must be a whole number between 1 and 10000.')
  }
  return value
}

export function validateRating(value: number | null): number | null {
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10)) {
    throw new RangeError('RIR and RPE values must be between 0 and 10.')
  }
  return value
}

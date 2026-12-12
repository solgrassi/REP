// Normalizes user-entered text and enforces domain-level numeric limits.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

// Parses a non-negative decimal string with either comma or point notation without accepting grouping syntax.
export function parseLocalizedDecimal(value: string): number | null {
  const normalized = value.trim()
  if (!normalized) return null
  if (!/^(?:\d+(?:[,.]\d*)?|[,.]\d+)$/.test(normalized)) return null
  const parsed = Number(normalized.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

// Strips control characters, trims surrounding whitespace, and enforces a maximum string length.
export function normalizeText(value: string, maxLength: number): string {
  if (!Number.isInteger(maxLength) || maxLength < 1) {
    throw new RangeError('The maximum text length must be a positive integer.')
  }

  return value.replace(CONTROL_CHARACTERS, '').trim().slice(0, maxLength)
}

// Normalizes a string and requires at least one non-whitespace character.
export function requireText(value: string, maxLength: number, fieldName: string): string {
  const normalized = normalizeText(value, maxLength)
  if (normalized.length === 0) throw new Error(`${fieldName} no puede estar vacío.`)
  return normalized
}

// Validates that weight is a finite non-negative number within the supported range.
export function validateWeight(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 10_000) {
    throw new RangeError('El peso debe ser un número válido entre 0 y 10000.')
  }
  return value
}

// Validates that repetitions form a positive integer within the supported range.
export function validateRepetitions(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 10_000) {
    throw new RangeError('Las repeticiones deben ser un entero entre 1 y 10000.')
  }
  return value
}

// Validates optional RIR or RPE ratings on the 0 to 10 scale.
export function validateRating(value: number | null): number | null {
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10)) {
    throw new RangeError('Los valores de RIR y RPE deben estar entre 0 y 10.')
  }
  return value
}

// Validates that an order number is a positive integer within the supported range.
export function validateOrderNumber(value: number, label = 'El número de orden'): number {
  if (!Number.isInteger(value) || value < 1 || value > 9_999) {
    throw new RangeError(`${label} debe ser un entero positivo entre 1 y 9999.`)
  }
  return value
}

// Validates optional rest duration in seconds as a whole number between 0 and 3600.
export function validateRestSeconds(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null
  if (!Number.isInteger(value) || value < 0 || value > 3_600) {
    throw new RangeError('El tiempo de descanso debe ser un entero entre 0 y 3600 segundos.')
  }
  return value
}

// Validates recorded rest interval durations in seconds (1 to 3600s each, up to 100 intervals per exercise).
export function validateRestIntervals(values: readonly number[] | undefined): number[] {
  if (!values) return []
  if (values.length > 100) {
    throw new RangeError('No se pueden registrar más de 100 descansos por ejercicio.')
  }
  return values.map((seconds) => {
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3_600) {
      throw new RangeError('Cada descanso registrado debe durar entre 1 y 3600 segundos.')
    }
    return seconds
  })
}

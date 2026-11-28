export type ColumnFilterKind = 'text' | 'traffic' | 'duration'

export const TEXT_OPERATORS = [
  'contains',
  'notContains',
  'equals',
  'notEquals',
  'startsWith',
  'endsWith',
  'isEmpty',
  'isNotEmpty',
] as const
export const NUMBER_OPERATORS = ['>', '>=', '<', '<='] as const

export type TextOperator = (typeof TEXT_OPERATORS)[number]
export type NumberOperator = (typeof NUMBER_OPERATORS)[number]
export type ColumnFilterOperator = TextOperator | NumberOperator

export const NUMBER_OPERATOR_LABELS: Record<NumberOperator, string> = {
  '>': '>',
  '>=': '≥',
  '<': '<',
  '<=': '≤',
}

export const UNIT_FACTORS: Record<
  Exclude<ColumnFilterKind, 'text'>,
  Record<string, number>
> = {
  traffic: { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 },
  duration: { seconds: 1_000, minutes: 60_000, hours: 3_600_000 },
}

const DEFAULT_UNITS: Record<Exclude<ColumnFilterKind, 'text'>, string> = {
  traffic: 'KB',
  duration: 'minutes',
}

export interface ColumnFilterItem {
  id: number
  field: string
  operator: ColumnFilterOperator
  value: string
  unit: string
}

export interface ColumnFilterColumn {
  field: string
  label: string
  kind: ColumnFilterKind
}

let nextFilterId = 1

export const createColumnFilterItem = (
  column: ColumnFilterColumn,
): ColumnFilterItem => ({
  id: nextFilterId++,
  field: column.field,
  operator: column.kind === 'text' ? 'contains' : '>',
  value: '',
  unit: column.kind === 'text' ? '' : DEFAULT_UNITS[column.kind],
})

export const isValuelessOperator = (operator: ColumnFilterOperator) =>
  operator === 'isEmpty' || operator === 'isNotEmpty'

export const isColumnFilterActive = (item: ColumnFilterItem) => {
  if (isValuelessOperator(item.operator)) return true
  const value = item.value.trim()
  if (!value) return false
  return (NUMBER_OPERATORS as readonly string[]).includes(item.operator)
    ? Number.isFinite(Number(value))
    : true
}

const matchText = (
  operator: TextOperator,
  cellValue: string,
  needle: string,
) => {
  switch (operator) {
    case 'contains':
      return cellValue.includes(needle)
    case 'notContains':
      return !cellValue.includes(needle)
    case 'equals':
      return cellValue === needle
    case 'notEquals':
      return cellValue !== needle
    case 'startsWith':
      return cellValue.startsWith(needle)
    case 'endsWith':
      return cellValue.endsWith(needle)
    case 'isEmpty':
      return cellValue.trim() === ''
    case 'isNotEmpty':
      return cellValue.trim() !== ''
  }
}

const matchNumber = (
  operator: NumberOperator,
  cellValue: number,
  threshold: number,
) => {
  switch (operator) {
    case '>':
      return cellValue > threshold
    case '>=':
      return cellValue >= threshold
    case '<':
      return cellValue < threshold
    case '<=':
      return cellValue <= threshold
  }
}

export const buildColumnFilterPredicate = <Row>(
  items: ColumnFilterItem[],
  getKind: (field: string) => ColumnFilterKind | undefined,
  getValue: (row: Row, field: string) => string | number,
): ((row: Row) => boolean) | null => {
  const predicates: ((row: Row) => boolean)[] = []

  for (const item of items) {
    const kind = getKind(item.field)
    if (!kind || !isColumnFilterActive(item)) continue

    if (kind === 'text') {
      const operator = item.operator as TextOperator
      const needle = item.value.trim().toLowerCase()
      predicates.push((row) =>
        matchText(
          operator,
          String(getValue(row, item.field) ?? '').toLowerCase(),
          needle,
        ),
      )
    } else {
      const operator = item.operator as NumberOperator
      const threshold =
        Number(item.value) * (UNIT_FACTORS[kind][item.unit] ?? 1)
      predicates.push((row) =>
        matchNumber(
          operator,
          Number(getValue(row, item.field)) || 0,
          threshold,
        ),
      )
    }
  }

  if (predicates.length === 0) return null
  return (row) => predicates.every((predicate) => predicate(row))
}

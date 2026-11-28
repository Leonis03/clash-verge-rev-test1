import { AddRounded, CloseRounded } from '@mui/icons-material'
import {
  Box,
  Button,
  IconButton,
  MenuItem,
  Popover,
  TextField,
} from '@mui/material'
import { useTranslation } from 'react-i18next'

import {
  type ColumnFilterColumn,
  type ColumnFilterItem,
  type ColumnFilterOperator,
  createColumnFilterItem,
  isValuelessOperator,
  NUMBER_OPERATOR_LABELS,
  NUMBER_OPERATORS,
  type NumberOperator,
  TEXT_OPERATORS,
  type TextOperator,
  UNIT_FACTORS,
} from './connection-column-filter'

interface PanelProps {
  anchorEl: HTMLElement | null
  columns: ColumnFilterColumn[]
  items: ColumnFilterItem[]
  focusId: number | null
  onChange: (items: ColumnFilterItem[]) => void
  onClose: () => void
}

export const ColumnFilterPanel = ({
  anchorEl,
  columns,
  items,
  focusId,
  onChange,
  onClose,
}: PanelProps) => {
  const { t } = useTranslation()
  const kindOf = (field: string) =>
    columns.find((column) => column.field === field)?.kind ?? 'text'

  const updateItem = (id: number, patch: Partial<ColumnFilterItem>) =>
    onChange(
      items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )

  const changeField = (item: ColumnFilterItem, field: string) => {
    const column = columns.find((each) => each.field === field)
    if (!column) return
    if (column.kind === kindOf(item.field)) {
      updateItem(item.id, { field })
      return
    }
    const fresh = createColumnFilterItem(column)
    updateItem(item.id, { ...fresh, id: item.id })
  }

  const addItem = () => {
    const column = columns[0]
    if (column) onChange([...items, createColumnFilterItem(column)])
  }

  return (
    <Popover
      open={anchorEl !== null}
      anchorEl={anchorEl}
      onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{ paper: { sx: { p: 2, maxWidth: 'calc(100vw - 32px)' } } }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {items.map((item) => {
          const kind = kindOf(item.field)
          const operators = kind === 'text' ? TEXT_OPERATORS : NUMBER_OPERATORS
          return (
            <Box
              key={item.id}
              sx={{ display: 'flex', alignItems: 'flex-end', gap: 1 }}
            >
              <IconButton
                size="small"
                aria-label={t('connections.components.columnFilter.remove')}
                title={t('connections.components.columnFilter.remove')}
                onClick={() =>
                  onChange(items.filter((each) => each.id !== item.id))
                }
              >
                <CloseRounded fontSize="small" />
              </IconButton>
              <TextField
                select
                size="small"
                variant="standard"
                label={t('connections.components.columnFilter.column')}
                value={item.field}
                onChange={(event) => changeField(item, event.target.value)}
                sx={{ width: 130 }}
              >
                {columns.map((column) => (
                  <MenuItem key={column.field} value={column.field}>
                    {column.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                variant="standard"
                label={t('connections.components.columnFilter.operator')}
                value={item.operator}
                onChange={(event) =>
                  updateItem(item.id, {
                    operator: event.target.value as ColumnFilterOperator,
                  })
                }
                sx={{ width: kind === 'text' ? 110 : 60 }}
              >
                {operators.map((operator) => (
                  <MenuItem key={operator} value={operator}>
                    {kind === 'text'
                      ? t(
                          `connections.components.columnFilter.operators.${operator as TextOperator}`,
                        )
                      : NUMBER_OPERATOR_LABELS[operator as NumberOperator]}
                  </MenuItem>
                ))}
              </TextField>
              {!isValuelessOperator(item.operator) && (
                <TextField
                  size="small"
                  variant="standard"
                  label={t('connections.components.columnFilter.value')}
                  value={item.value}
                  autoFocus={item.id === focusId}
                  type={kind === 'text' ? 'text' : 'number'}
                  onChange={(event) =>
                    updateItem(item.id, { value: event.target.value })
                  }
                  slotProps={{
                    htmlInput:
                      kind === 'text' ? undefined : { min: 0, step: 'any' },
                  }}
                  sx={{ width: kind === 'text' ? 160 : 90 }}
                />
              )}
              {kind !== 'text' && (
                <TextField
                  select
                  size="small"
                  variant="standard"
                  label={t('connections.components.columnFilter.unit')}
                  value={item.unit}
                  onChange={(event) =>
                    updateItem(item.id, { unit: event.target.value })
                  }
                  sx={{ width: 70 }}
                >
                  {Object.keys(UNIT_FACTORS[kind]).map((unit) => (
                    <MenuItem key={unit} value={unit}>
                      {kind === 'duration'
                        ? t(
                            `connections.components.columnFilter.units.${unit as 'seconds' | 'minutes' | 'hours'}`,
                          )
                        : unit}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </Box>
          )
        })}
        <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
          <Button size="small" startIcon={<AddRounded />} onClick={addItem}>
            {t('connections.components.columnFilter.add')}
          </Button>
          {items.length > 0 && (
            <Button size="small" color="inherit" onClick={() => onChange([])}>
              {t('connections.components.columnFilter.clearAll')}
            </Button>
          )}
        </Box>
      </Box>
    </Popover>
  )
}

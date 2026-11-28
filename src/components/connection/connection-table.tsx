import {
  ArrowDownwardRounded,
  ArrowUpwardRounded,
  FilterAltRounded,
  MoreVertRounded,
  ViewColumnRounded,
  VisibilityOffRounded,
} from '@mui/icons-material'
import {
  Button,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material'
import { alpha, styled, useTheme } from '@mui/material/styles'
import { useLocalStorage } from 'foxact/use-local-storage'
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type TouchEvent as ReactTouchEvent,
  type UIEvent as ReactUIEvent,
} from 'react'
import { useTranslation } from 'react-i18next'

import {
  buildColumnFilterPredicate,
  type ColumnFilterColumn,
  type ColumnFilterItem,
  type ColumnFilterKind,
  createColumnFilterItem,
  isColumnFilterActive,
} from './connection-column-filter'
import { ColumnFilterPanel } from './connection-column-filter-panel'
import {
  ConnectionColumnManager,
  type ConnectionColumnOption,
} from './connection-column-manager'
import { RelativeTime } from './connection-relative-time'
import {
  formatConnectionChains,
  formatConnectionTraffic,
  getConnectionDestination,
  getConnectionHost,
  getConnectionProcess,
  getConnectionRule,
  getConnectionSource,
  getConnectionStartTime,
  getConnectionTypeLabel,
} from './connection-row-view'
import type { ConnectionRuleKind } from './connection-rule'

const ROW_HEIGHT = 40
const RESIZE_HANDLE_WIDTH = 12
const OVERSCAN_ROWS = 6
const MAX_ROW_SNAPSHOT_CACHE_SIZE = 2_000

// Keeps the resize cursor and suppresses text selection while the pointer
// drifts off the narrow handle during a drag.
const lockBodyForResize = () => {
  const { style } = document.body
  const { cursor, userSelect } = style
  style.cursor = 'col-resize'
  style.userSelect = 'none'
  return () => {
    style.cursor = cursor
    style.userSelect = userSelect
  }
}

const CELL_HORIZONTAL_PADDING = 16

const SORT_INDICATOR_FALLBACK_WIDTH = 10

// Range geometry reflects the laid-out text (letter-spacing included) even when
// the cell clips it with an ellipsis.
const measureContentWidth = (element: Element) => {
  const range = document.createRange()
  range.selectNodeContents(element)
  return range.getBoundingClientRect().width
}

const RowsContainer = styled('div')(({ theme }) => ({
  position: 'relative',
  '& > [data-connection-row]:hover': {
    backgroundColor: theme.palette.action.hover,
  },
}))

const reconcileColumnOrder = (
  storedOrder: string[],
  baseFields: string[],
): string[] => {
  const filtered = storedOrder.filter((field) => baseFields.includes(field))
  const missing = baseFields.filter((field) => !filtered.includes(field))
  return [...filtered, ...missing]
}

type ColumnField =
  | 'host'
  | 'download'
  | 'upload'
  | 'dlSpeed'
  | 'ulSpeed'
  | 'chains'
  | 'rule'
  | 'process'
  | 'time'
  | 'source'
  | 'remoteDestination'
  | 'type'

type ColumnSizingState = Record<string, number>
type VisibilityState = Record<string, boolean>

interface BaseColumn {
  field: ColumnField
  headerName: string
  width: number
  minWidth: number
  maxWidth?: number
  align?: 'left' | 'right'
  cell?: (row: IConnectionsItem, snapshot: TableRowSnapshot) => string
  filterKind?: ColumnFilterKind
}

interface DisplayColumn extends BaseColumn {
  size: number
}

interface SortingState {
  id: ColumnField
  desc: boolean
}

interface TableRowSnapshot {
  row: IConnectionsItem
  host: string
  process: string
  source: string
  destination: string
  chainsText: string
  ruleText: string
  typeLabel: string
  startTime: number
  uploadText: string
  downloadText: string
  uploadSpeedText: string
  downloadSpeedText: string
}

const resolveColumnSize = (
  column: BaseColumn,
  storedSize: number | undefined,
) => {
  if (typeof storedSize !== 'number' || !Number.isFinite(storedSize)) {
    return column.width
  }

  const boundedMin = Math.max(column.minWidth, storedSize)
  return column.maxWidth === undefined
    ? boundedMin
    : Math.min(column.maxWidth, boundedMin)
}

const sameStaticConnection = (
  left: IConnectionsItem,
  right: IConnectionsItem,
) =>
  left.metadata === right.metadata &&
  left.chains === right.chains &&
  left.rule === right.rule &&
  left.rulePayload === right.rulePayload &&
  left.start === right.start

const sameTrafficConnection = (
  left: IConnectionsItem,
  right: IConnectionsItem,
) =>
  left.upload === right.upload &&
  left.download === right.download &&
  left.curUpload === right.curUpload &&
  left.curDownload === right.curDownload

const createTableRowSnapshot = (
  row: IConnectionsItem,
  previous?: TableRowSnapshot,
) => {
  const previousRow = previous?.row
  const sameStatic = previousRow && sameStaticConnection(previousRow, row)
  const sameTraffic = previousRow && sameTrafficConnection(previousRow, row)

  if (sameStatic && sameTraffic && previous) return previous

  const upload = row.upload ?? 0
  const download = row.download ?? 0
  const curUpload = row.curUpload ?? 0
  const curDownload = row.curDownload ?? 0

  return {
    row,
    host: sameStatic && previous ? previous.host : getConnectionHost(row),
    process:
      sameStatic && previous ? previous.process : getConnectionProcess(row),
    source: sameStatic && previous ? previous.source : getConnectionSource(row),
    destination:
      sameStatic && previous
        ? previous.destination
        : getConnectionDestination(row),
    chainsText:
      sameStatic && previous
        ? previous.chainsText
        : formatConnectionChains(row.chains),
    ruleText:
      sameStatic && previous ? previous.ruleText : getConnectionRule(row),
    typeLabel:
      sameStatic && previous ? previous.typeLabel : getConnectionTypeLabel(row),
    startTime:
      sameStatic && previous ? previous.startTime : getConnectionStartTime(row),
    uploadText:
      sameTraffic && previous
        ? previous.uploadText
        : formatConnectionTraffic(upload),
    downloadText:
      sameTraffic && previous
        ? previous.downloadText
        : formatConnectionTraffic(download),
    uploadSpeedText:
      sameTraffic && previous
        ? previous.uploadSpeedText
        : `${formatConnectionTraffic(curUpload)}/s`,
    downloadSpeedText:
      sameTraffic && previous
        ? previous.downloadSpeedText
        : `${formatConnectionTraffic(curDownload)}/s`,
  }
}

const getConnectionCellValue = (
  field: ColumnField,
  snapshot: TableRowSnapshot,
) => {
  switch (field) {
    case 'host':
      return snapshot.host
    case 'download':
      return snapshot.row.download ?? 0
    case 'upload':
      return snapshot.row.upload ?? 0
    case 'dlSpeed':
      return snapshot.row.curDownload ?? 0
    case 'ulSpeed':
      return snapshot.row.curUpload ?? 0
    case 'chains':
      return snapshot.chainsText
    case 'rule':
      return snapshot.ruleText
    case 'process':
      return snapshot.process
    case 'time':
      return snapshot.startTime
    case 'source':
      return snapshot.source
    case 'remoteDestination':
      return snapshot.destination
    case 'type':
      return snapshot.typeLabel
    default:
      return ''
  }
}

const getConnectionFilterValue = (
  field: ColumnField,
  snapshot: TableRowSnapshot,
) =>
  field === 'time'
    ? Date.now() - snapshot.startTime
    : getConnectionCellValue(field, snapshot)

// Kept across page navigation, like the page's other filters.
let savedColumnFilters: ColumnFilterItem[] = []
const saveColumnFilters = (items: ColumnFilterItem[]) => {
  savedColumnFilters = items
}

const compareConnectionCellValue = (
  field: ColumnField,
  left: IConnectionsItem,
  right: IConnectionsItem,
  getSnapshot: (row: IConnectionsItem) => TableRowSnapshot,
) => {
  switch (field) {
    case 'download':
      return (left.download ?? 0) - (right.download ?? 0)
    case 'upload':
      return (left.upload ?? 0) - (right.upload ?? 0)
    case 'dlSpeed':
      return (left.curDownload ?? 0) - (right.curDownload ?? 0)
    case 'ulSpeed':
      return (left.curUpload ?? 0) - (right.curUpload ?? 0)
  }
  const leftValue = getConnectionCellValue(field, getSnapshot(left))
  const rightValue = getConnectionCellValue(field, getSnapshot(right))

  if (typeof leftValue === 'number' || typeof rightValue === 'number') {
    return (Number(leftValue) || 0) - (Number(rightValue) || 0)
  }

  return String(leftValue ?? '').localeCompare(String(rightValue ?? ''))
}

const renderCell = (
  column: DisplayColumn,
  row: IConnectionsItem,
  snapshot: TableRowSnapshot,
) => {
  if (column.cell) return column.cell(row, snapshot)
  if (column.field === 'time')
    return <RelativeTime start={snapshot.row.start} />
  return getConnectionCellValue(column.field, snapshot)
}

interface RowComponentProps {
  row: IConnectionsItem
  columns: DisplayColumn[]
  onShowDetail: (id: string, preferredKind?: ConnectionRuleKind) => void
  getSnapshot: (row: IConnectionsItem) => TableRowSnapshot
  borderColor: string
  selected: boolean
  selectedBackground: string
  virtualTop: number
}

const RowComponent = memo(
  function RowComponent({
    row,
    columns,
    onShowDetail,
    getSnapshot,
    borderColor,
    selected,
    selectedBackground,
    virtualTop,
  }: RowComponentProps) {
    const handleClick = useCallback(
      (event: ReactMouseEvent<HTMLDivElement>) => {
        const field =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('[data-connection-field]')
                ?.dataset.connectionField
            : undefined
        const preferredKind =
          field === 'process'
            ? 'process'
            : field === 'source'
              ? 'source'
              : field === 'remoteDestination'
                ? 'destination'
                : 'domain'
        onShowDetail(row.id, preferredKind)
      },
      [onShowDetail, row.id],
    )
    const snapshot = getSnapshot(row)

    return (
      <div
        data-connection-row
        style={{
          display: 'flex',
          position: 'absolute',
          top: virtualTop,
          left: 0,
          right: 0,
          height: ROW_HEIGHT,
          cursor: 'pointer',
          borderBottom: `1px solid ${borderColor}`,
          backgroundColor: selected ? selectedBackground : undefined,
        }}
        onClick={handleClick}
      >
        {columns.map((column) => (
          <div
            key={column.field}
            data-connection-field={column.field}
            style={{
              boxSizing: 'border-box',
              flex: `0 0 ${column.size}px`,
              minWidth: column.minWidth,
              maxWidth: column.maxWidth,
              padding: '8px',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              justifyContent:
                column.align === 'right' ? 'flex-end' : 'flex-start',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {renderCell(column, row, snapshot)}
          </div>
        ))}
      </div>
    )
  },
  (prev, next) =>
    prev.row === next.row &&
    prev.columns === next.columns &&
    prev.virtualTop === next.virtualTop &&
    prev.onShowDetail === next.onShowDetail &&
    prev.getSnapshot === next.getSnapshot &&
    prev.borderColor === next.borderColor &&
    prev.selected === next.selected &&
    prev.selectedBackground === next.selectedBackground,
)

interface HeaderCellProps {
  column: DisplayColumn
  isLast: boolean
  sortDesc: boolean | undefined
  menuOpen: boolean
  menuLabel: string
  filtered: boolean
  filterLabel: string
  textSecondary: string
  headerBackground: string
  separatorColor: string
  accentColor: string
  onToggleSorting: (field: ColumnField) => void
  onOpenMenu: (field: ColumnField, anchorEl: HTMLElement) => void
  onOpenFilter: (field: ColumnField, anchorEl: HTMLElement) => void
  onAutosize: (column: DisplayColumn) => void
  onResizeMouseDown: (
    column: DisplayColumn,
    event: ReactMouseEvent<HTMLDivElement>,
  ) => void
  onResizeTouchStart: (
    column: DisplayColumn,
    event: ReactTouchEvent<HTMLDivElement>,
  ) => void
}

const HeaderCell = memo(function HeaderCell({
  column,
  isLast,
  sortDesc,
  menuOpen,
  menuLabel,
  filtered,
  filterLabel,
  textSecondary,
  headerBackground,
  separatorColor,
  accentColor,
  onToggleSorting,
  onOpenMenu,
  onOpenFilter,
  onAutosize,
  onResizeMouseDown,
  onResizeTouchStart,
}: HeaderCellProps) {
  const [hovered, setHovered] = useState(false)
  const [labelTruncated, setLabelTruncated] = useState(false)
  const [resizeHovered, setResizeHovered] = useState(false)
  const labelRef = useRef<HTMLSpanElement | null>(null)
  const sorted = sortDesc !== undefined
  const alignRight = column.align === 'right'

  const handleMouseEnter = () => {
    setHovered(true)
    const label = labelRef.current
    setLabelTruncated(!!label && label.scrollWidth > label.clientWidth)
  }

  // Unsorted columns show a faint arrow on hover as a sort affordance;
  // right-aligned columns always reserve its space so labels don't shift.
  const indicator =
    sorted || hovered || alignRight ? (
      <span
        aria-hidden={!sorted}
        style={{
          flexShrink: 0,
          opacity: sorted ? 1 : hovered ? 0.4 : 0,
        }}
      >
        {sortDesc ? '▼' : '▲'}
      </span>
    ) : null

  return (
    <div
      data-header-field={column.field}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        position: 'relative',
        boxSizing: 'border-box',
        flex: `0 0 ${column.size}px`,
        minWidth: column.minWidth,
        maxWidth: column.maxWidth,
        fontSize: 13,
        fontWeight: 600,
        color: textSecondary,
        userSelect: 'none',
      }}
    >
      <button
        type="button"
        onClick={() => onToggleSorting(column.field)}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: alignRight ? 'flex-end' : 'flex-start',
          gap: 4,
          padding: 8,
          border: 0,
          background: 'transparent',
          color: 'inherit',
          font: 'inherit',
          textAlign: alignRight ? 'right' : 'left',
          whiteSpace: 'nowrap',
          cursor: 'pointer',
        }}
      >
        <Tooltip title={labelTruncated ? column.headerName : ''}>
          <span
            ref={labelRef}
            data-header-label
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {column.headerName}
          </span>
        </Tooltip>
        {filtered && (
          <span
            role="button"
            aria-label={filterLabel}
            title={filterLabel}
            onClick={(event) => {
              event.stopPropagation()
              const cell = event.currentTarget.closest<HTMLElement>(
                '[data-header-field]',
              )
              if (cell) onOpenFilter(column.field, cell)
            }}
            style={{
              flexShrink: 0,
              display: 'inline-flex',
              color: accentColor,
            }}
          >
            <FilterAltRounded sx={{ fontSize: 14 }} />
          </span>
        )}
        {indicator}
      </button>
      <IconButton
        size="small"
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={(event) => onOpenMenu(column.field, event.currentTarget)}
        sx={{
          position: 'absolute',
          // Opposite the label so the sort indicator stays visible on hover.
          ...(alignRight ? { left: 6 } : { right: 6 }),
          p: '1px',
          color: 'inherit',
          bgcolor: headerBackground,
          '&:hover': { bgcolor: headerBackground },
          opacity: hovered || menuOpen ? 1 : 0,
          '&:focus-visible': { opacity: 1 },
        }}
      >
        <MoreVertRounded sx={{ fontSize: 16 }} />
      </IconButton>
      <div
        onMouseDown={(event) => onResizeMouseDown(column, event)}
        onTouchStart={(event) => onResizeTouchStart(column, event)}
        onDoubleClick={() => onAutosize(column)}
        onMouseEnter={() => setResizeHovered(true)}
        onMouseLeave={() => setResizeHovered(false)}
        style={{
          cursor: 'col-resize',
          position: 'absolute',
          right: 0,
          top: 0,
          zIndex: 1,
          width: RESIZE_HANDLE_WIDTH,
          height: '100%',
          transform: isLast ? undefined : 'translateX(50%)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <div
          style={{
            width: resizeHovered ? 2 : 1,
            height: resizeHovered ? '70%' : '50%',
            borderRadius: 1,
            backgroundColor: resizeHovered ? accentColor : separatorColor,
          }}
        />
      </div>
    </div>
  )
})

interface Props {
  connections: IConnectionsItem[]
  onShowDetail: (id: string, preferredKind?: ConnectionRuleKind) => void
  columnManagerOpen: boolean
  onOpenColumnManager: () => void
  onCloseColumnManager: () => void
}

export const ConnectionTable = (props: Props) => {
  const {
    connections,
    onShowDetail: rawOnShowDetail,
    columnManagerOpen,
    onOpenColumnManager,
    onCloseColumnManager,
  } = props
  const onShowDetailRef = useRef(rawOnShowDetail)
  onShowDetailRef.current = rawOnShowDetail
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const onShowDetail = useCallback(
    (id: string, preferredKind?: ConnectionRuleKind) => {
      setSelectedId(id)
      onShowDetailRef.current(id, preferredKind)
    },
    [],
  )
  const { t } = useTranslation()
  const theme = useTheme()
  const [columnWidths, setColumnWidths] = useLocalStorage<ColumnSizingState>(
    'connection-table-widths',
    {},
  )

  const [columnVisibilityModel, setColumnVisibilityModel] =
    useLocalStorage<VisibilityState>(
      'connection-table-visibility',
      {},
      {
        serializer: JSON.stringify,
        deserializer: (value) => {
          try {
            const parsed = JSON.parse(value)
            if (parsed && typeof parsed === 'object') return parsed
          } catch (err) {
            console.warn('Failed to parse connection-table-visibility', err)
          }
          return {}
        },
      },
    )

  const [columnOrder, setColumnOrder] = useLocalStorage<string[]>(
    'connection-table-order',
    [],
    {
      serializer: JSON.stringify,
      deserializer: (value) => {
        try {
          const parsed = JSON.parse(value)
          if (Array.isArray(parsed)) return parsed
        } catch (err) {
          console.warn('Failed to parse connection-table-order', err)
        }
        return []
      },
    },
  )

  const baseColumns = useMemo<BaseColumn[]>(() => {
    return [
      {
        field: 'host',
        headerName: t('connections.components.fields.host'),
        width: 180,
        minWidth: 140,
      },
      {
        field: 'download',
        headerName: t('shared.labels.downloaded'),
        width: 96,
        minWidth: 60,
        align: 'right',
        cell: (_, snapshot) => snapshot.downloadText,
        filterKind: 'traffic',
      },
      {
        field: 'upload',
        headerName: t('shared.labels.uploaded'),
        width: 96,
        minWidth: 60,
        align: 'right',
        cell: (_, snapshot) => snapshot.uploadText,
        filterKind: 'traffic',
      },
      {
        field: 'dlSpeed',
        headerName: t('connections.components.fields.dlSpeed'),
        width: 96,
        minWidth: 60,
        align: 'right',
        cell: (_, snapshot) => snapshot.downloadSpeedText,
        filterKind: 'traffic',
      },
      {
        field: 'ulSpeed',
        headerName: t('connections.components.fields.ulSpeed'),
        width: 96,
        minWidth: 60,
        align: 'right',
        cell: (_, snapshot) => snapshot.uploadSpeedText,
        filterKind: 'traffic',
      },
      {
        field: 'chains',
        headerName: t('connections.components.fields.chains'),
        width: 280,
        minWidth: 160,
      },
      {
        field: 'rule',
        headerName: t('connections.components.fields.rule'),
        width: 220,
        minWidth: 160,
      },
      {
        field: 'process',
        headerName: t('connections.components.fields.process'),
        width: 180,
        minWidth: 140,
      },
      {
        field: 'time',
        filterKind: 'duration',
        headerName: t('connections.components.fields.time'),
        width: 100,
        minWidth: 80,
        align: 'right',
      },
      {
        field: 'source',
        headerName: t('connections.components.fields.source'),
        width: 160,
        minWidth: 120,
      },
      {
        field: 'remoteDestination',
        headerName: t('connections.components.fields.destination'),
        width: 160,
        minWidth: 120,
      },
      {
        field: 'type',
        headerName: t('connections.components.fields.type'),
        width: 120,
        minWidth: 80,
      },
    ]
  }, [t])

  const orderedColumns = useMemo(() => {
    const baseFields = baseColumns.map((column) => column.field)
    const reconciledOrder = reconcileColumnOrder(columnOrder, baseFields)
    const byField: Partial<Record<ColumnField, BaseColumn>> = {}
    baseColumns.forEach((column) => {
      byField[column.field] = column
    })

    return reconciledOrder
      .map((field) => byField[field as ColumnField])
      .filter((column): column is BaseColumn => Boolean(column))
  }, [baseColumns, columnOrder])

  const visibleColumns = useMemo<DisplayColumn[]>(() => {
    return orderedColumns
      .filter(
        (column) => (columnVisibilityModel?.[column.field] ?? true) !== false,
      )
      .map((column) => ({
        ...column,
        size: resolveColumnSize(column, columnWidths?.[column.field]),
      }))
  }, [columnVisibilityModel, columnWidths, orderedColumns])

  const [sorting, setSorting] = useState<SortingState | null>(null)
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 0 })
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => () => resizeCleanupRef.current?.(), [])
  const rowSnapshotCacheRef = useRef(new Map<string, TableRowSnapshot>())
  const getRowSnapshot = useCallback((row: IConnectionsItem) => {
    const cache = rowSnapshotCacheRef.current
    const snapshot = createTableRowSnapshot(row, cache.get(row.id))
    cache.set(row.id, snapshot)
    if (cache.size > MAX_ROW_SNAPSHOT_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value
      if (oldestKey && oldestKey !== row.id) cache.delete(oldestKey)
    }
    return snapshot
  }, [])
  const updateViewport = useCallback((element: HTMLDivElement) => {
    setViewport((current) => {
      const next = {
        scrollTop: element.scrollTop,
        height: element.clientHeight,
      }
      return current.scrollTop === next.scrollTop &&
        current.height === next.height
        ? current
        : next
    })
  }, [])

  const setScrollContainer = useCallback(
    (element: HTMLDivElement | null) => {
      scrollContainerRef.current = element
      if (element) updateViewport(element)
    },
    [updateViewport],
  )

  useEffect(() => {
    const element = scrollContainerRef.current
    if (!element) return

    if (typeof ResizeObserver === 'undefined') {
      const handleResize = () => updateViewport(element)
      window.addEventListener('resize', handleResize)
      return () => window.removeEventListener('resize', handleResize)
    }

    const observer = new ResizeObserver(() => updateViewport(element))
    observer.observe(element)
    return () => observer.disconnect()
  }, [updateViewport])

  useEffect(() => {
    const cache = rowSnapshotCacheRef.current
    if (cache.size <= connections.length + OVERSCAN_ROWS * 4) return

    const activeIds = new Set<string>()
    for (let i = 0; i < connections.length; i++) {
      activeIds.add(connections[i].id)
    }
    cache.forEach((_, id) => {
      if (!activeIds.has(id)) cache.delete(id)
    })
  }, [connections])

  const [columnFilters, setColumnFilters] = useState(() => savedColumnFilters)
  const updateColumnFilters = useCallback((items: ColumnFilterItem[]) => {
    saveColumnFilters(items)
    setColumnFilters(items)
  }, [])
  const [filterPanel, setFilterPanel] = useState<{
    anchorEl: HTMLElement
    focusId: number | null
  } | null>(null)

  const filterColumns = useMemo<ColumnFilterColumn[]>(
    () =>
      orderedColumns.map((column) => ({
        field: column.field,
        label: column.headerName,
        kind: column.filterKind ?? 'text',
      })),
    [orderedColumns],
  )
  const filteredFields = useMemo(
    () =>
      new Set(
        columnFilters.filter(isColumnFilterActive).map((item) => item.field),
      ),
    [columnFilters],
  )

  const filteredConnections = useMemo(() => {
    const predicate = buildColumnFilterPredicate<IConnectionsItem>(
      columnFilters,
      (field) => filterColumns.find((column) => column.field === field)?.kind,
      (row, field) =>
        getConnectionFilterValue(field as ColumnField, getRowSnapshot(row)),
    )
    return predicate ? connections.filter(predicate) : connections
  }, [columnFilters, connections, filterColumns, getRowSnapshot])

  const openFilterPanel = useCallback(
    (field: ColumnField, anchorEl: HTMLElement) => {
      const existing = columnFilters.find((item) => item.field === field)
      if (existing) {
        setFilterPanel({ anchorEl, focusId: existing.id })
        return
      }
      const column = filterColumns.find((each) => each.field === field)
      if (!column) return
      const item = createColumnFilterItem(column)
      updateColumnFilters([...columnFilters, item])
      setFilterPanel({ anchorEl, focusId: item.id })
    },
    [columnFilters, filterColumns, updateColumnFilters],
  )
  const closeFilterPanel = useCallback(() => {
    setFilterPanel(null)
    updateColumnFilters(columnFilters.filter(isColumnFilterActive))
  }, [columnFilters, updateColumnFilters])

  const sortedConnections = useMemo(() => {
    if (!sorting) return filteredConnections

    const direction = sorting.desc ? -1 : 1
    return [...filteredConnections].sort(
      (left, right) =>
        compareConnectionCellValue(sorting.id, left, right, getRowSnapshot) *
        direction,
    )
  }, [filteredConnections, sorting, getRowSnapshot])

  useEffect(() => {
    const element = scrollContainerRef.current
    if (!element) return

    const maxScrollTop = Math.max(
      0,
      element.scrollHeight - element.clientHeight,
    )
    if (element.scrollTop <= maxScrollTop) return

    element.scrollTop = maxScrollTop
  }, [sortedConnections.length])

  const tableWidth = useMemo(
    () => visibleColumns.reduce((total, column) => total + column.size, 0),
    [visibleColumns],
  )
  const handleScroll = useCallback(
    (event: ReactUIEvent<HTMLDivElement>) => {
      updateViewport(event.currentTarget)
    },
    [updateViewport],
  )

  const bodyScrollTop = Math.max(0, viewport.scrollTop - ROW_HEIGHT)
  const firstVisibleRow = Math.min(
    sortedConnections.length,
    Math.max(0, Math.floor(bodyScrollTop / ROW_HEIGHT) - OVERSCAN_ROWS),
  )
  const lastVisibleRow = Math.max(
    firstVisibleRow,
    Math.min(
      sortedConnections.length,
      Math.ceil((bodyScrollTop + viewport.height) / ROW_HEIGHT) + OVERSCAN_ROWS,
    ),
  )
  const totalRowsHeight = sortedConnections.length * ROW_HEIGHT

  const toggleSorting = useCallback((field: ColumnField) => {
    setSorting((current) => {
      if (!current || current.id !== field) return { id: field, desc: false }
      if (!current.desc) return { id: field, desc: true }
      return null
    })
  }, [])

  const setColumnVisibility = useCallback(
    (field: ColumnField, visible: boolean) => {
      setColumnVisibilityModel((prev) => {
        const current = prev ?? {}
        const visibleCount = baseColumns.reduce((count, column) => {
          if (column.field === field) return count + (visible ? 1 : 0)
          return count + ((current[column.field] ?? true) !== false ? 1 : 0)
        }, 0)
        if (visibleCount === 0) return current

        const next: VisibilityState = {}
        baseColumns.forEach((column) => {
          if (column.field === field) {
            if (!visible) next[column.field] = false
          } else if (current[column.field] === false) {
            next[column.field] = false
          }
        })
        return next
      })
    },
    [baseColumns, setColumnVisibilityModel],
  )

  const handleManagerOrderChange = useCallback(
    (order: string[]) => {
      const baseFields = baseColumns.map((col) => col.field)
      setColumnOrder(reconcileColumnOrder(order, baseFields))
    },
    [baseColumns, setColumnOrder],
  )

  const handleResetColumns = useCallback(() => {
    setColumnVisibilityModel({})
    setColumnOrder(baseColumns.map((column) => column.field))
    setColumnWidths({})
    setSorting(null)
  }, [baseColumns, setColumnOrder, setColumnVisibilityModel, setColumnWidths])

  const managerColumns = useMemo<ConnectionColumnOption[]>(() => {
    return orderedColumns.map((column) => ({
      id: column.field,
      label: column.headerName,
      visible: (columnVisibilityModel?.[column.field] ?? true) !== false,
      toggleVisibility: (visible) => setColumnVisibility(column.field, visible),
    }))
  }, [columnVisibilityModel, orderedColumns, setColumnVisibility])

  const startResize = useCallback(
    (
      field: ColumnField,
      startClientX: number,
      startWidth: number,
      minWidth: number,
      maxWidth: number | undefined,
    ) => {
      resizeCleanupRef.current?.()
      const restoreBodyStyle = lockBodyForResize()
      const handleMove = (clientX: number) => {
        const nextWidth = Math.max(
          minWidth,
          startWidth + clientX - startClientX,
        )
        setColumnWidths((prev) => ({
          ...(prev ?? {}),
          [field]: maxWidth ? Math.min(maxWidth, nextWidth) : nextWidth,
        }))
      }

      const handleMouseMove = (event: MouseEvent) => handleMove(event.clientX)
      const handleTouchMove = (event: TouchEvent) => {
        const touch = event.touches[0]
        if (touch) handleMove(touch.clientX)
      }
      const cleanup = () => {
        window.removeEventListener('mousemove', handleMouseMove)
        window.removeEventListener('mouseup', cleanup)
        window.removeEventListener('touchmove', handleTouchMove)
        window.removeEventListener('touchend', cleanup)
        window.removeEventListener('touchcancel', cleanup)
        restoreBodyStyle()
        resizeCleanupRef.current = null
      }

      resizeCleanupRef.current = cleanup
      window.addEventListener('mousemove', handleMouseMove)
      window.addEventListener('mouseup', cleanup)
      window.addEventListener('touchmove', handleTouchMove, { passive: true })
      window.addEventListener('touchend', cleanup)
      window.addEventListener('touchcancel', cleanup)
    },
    [setColumnWidths],
  )

  const handleAutosize = useCallback(
    (column: DisplayColumn) => {
      const container = scrollContainerRef.current
      if (!container) return

      let width = 0
      const header = container.querySelector(
        `[data-header-field="${column.field}"]`,
      )
      const label = header?.querySelector('[data-header-label]')
      if (label) {
        const extras = Array.from(
          label.parentElement?.querySelectorAll(
            ':scope > span:not([data-header-label])',
          ) ?? [],
        )
        width =
          measureContentWidth(label) +
          (extras.length
            ? extras.reduce(
                (total, extra) =>
                  total + extra.getBoundingClientRect().width + 4,
                0,
              )
            : SORT_INDICATOR_FALLBACK_WIDTH + 4) +
          CELL_HORIZONTAL_PADDING
      }
      // Like DataGrid, only the rendered (visible) rows are measured.
      container
        .querySelectorAll(`[data-connection-field="${column.field}"]`)
        .forEach((cell) => {
          width = Math.max(
            width,
            measureContentWidth(cell) + CELL_HORIZONTAL_PADDING,
          )
        })
      if (width === 0) return

      const nextWidth = Math.max(column.minWidth, Math.ceil(width) + 1)
      setColumnWidths((prev) => ({
        ...(prev ?? {}),
        [column.field]:
          column.maxWidth === undefined
            ? nextWidth
            : Math.min(column.maxWidth, nextWidth),
      }))
    },
    [setColumnWidths],
  )

  const handleResizeMouseDown = useCallback(
    (column: DisplayColumn, event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault()
      event.stopPropagation()
      startResize(
        column.field,
        event.clientX,
        column.size,
        column.minWidth,
        column.maxWidth,
      )
    },
    [startResize],
  )

  const handleResizeTouchStart = useCallback(
    (column: DisplayColumn, event: ReactTouchEvent<HTMLDivElement>) => {
      event.stopPropagation()
      const touch = event.touches[0]
      if (!touch) return
      startResize(
        column.field,
        touch.clientX,
        column.size,
        column.minWidth,
        column.maxWidth,
      )
    },
    [startResize],
  )

  const [columnMenu, setColumnMenu] = useState<{
    field: ColumnField
    anchorEl: HTMLElement
  } | null>(null)
  const handleOpenColumnMenu = useCallback(
    (field: ColumnField, anchorEl: HTMLElement) =>
      setColumnMenu({ field, anchorEl }),
    [],
  )
  const closeColumnMenu = useCallback(() => setColumnMenu(null), [])
  const menuField = columnMenu?.field
  const menuSortDesc =
    menuField && sorting?.id === menuField ? sorting.desc : undefined

  const borderColor = theme.palette.divider
  const selectedBackground = alpha(
    theme.palette.primary.main,
    theme.palette.action.selectedOpacity,
  )
  const headerBackground = theme.palette.background.paper
  const textSecondary = theme.palette.text.secondary

  return (
    <>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          flex: 1,
          minHeight: 0,
          position: 'relative',
          fontFamily: theme.typography.fontFamily,
        }}
      >
        <div
          ref={setScrollContainer}
          onScroll={handleScroll}
          style={{
            flex: 1,
            minHeight: 0,
            overflow: 'auto',
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
            borderRadius: 8,
          }}
        >
          <div
            style={{
              minWidth: '100%',
              width: tableWidth,
            }}
          >
            <div
              style={{
                position: 'sticky',
                top: 0,
                zIndex: 2,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  borderBottom: `1px solid ${borderColor}`,
                  backgroundColor: headerBackground,
                }}
              >
                {visibleColumns.map((column, index) => (
                  <HeaderCell
                    key={column.field}
                    column={column}
                    isLast={index === visibleColumns.length - 1}
                    sortDesc={
                      sorting?.id === column.field ? sorting.desc : undefined
                    }
                    menuOpen={menuField === column.field}
                    menuLabel={t('connections.components.columnMenu.label')}
                    filtered={filteredFields.has(column.field)}
                    filterLabel={t(
                      'connections.components.columnFilter.active',
                    )}
                    textSecondary={textSecondary}
                    headerBackground={headerBackground}
                    separatorColor={borderColor}
                    accentColor={theme.palette.primary.main}
                    onToggleSorting={toggleSorting}
                    onOpenMenu={handleOpenColumnMenu}
                    onOpenFilter={openFilterPanel}
                    onAutosize={handleAutosize}
                    onResizeMouseDown={handleResizeMouseDown}
                    onResizeTouchStart={handleResizeTouchStart}
                  />
                ))}
              </div>
            </div>
            <RowsContainer style={{ height: totalRowsHeight }}>
              {Array.from(
                { length: lastVisibleRow - firstVisibleRow },
                (_, offset) => {
                  const index = firstVisibleRow + offset
                  const row = sortedConnections[index]
                  if (!row) return null

                  return (
                    <RowComponent
                      key={row.id}
                      row={row}
                      columns={visibleColumns}
                      onShowDetail={onShowDetail}
                      getSnapshot={getRowSnapshot}
                      borderColor={borderColor}
                      selected={row.id === selectedId}
                      selectedBackground={selectedBackground}
                      virtualTop={index * ROW_HEIGHT}
                    />
                  )
                },
              )}
            </RowsContainer>
            {sortedConnections.length === 0 && connections.length > 0 && (
              <div
                style={{
                  position: 'sticky',
                  left: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: 16,
                  fontSize: 13,
                  color: textSecondary,
                }}
              >
                {t('connections.components.columnFilter.noResults')}
                <Button size="small" onClick={() => updateColumnFilters([])}>
                  {t('connections.components.columnFilter.clearAll')}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      <Menu
        open={columnMenu !== null}
        anchorEl={columnMenu?.anchorEl}
        onClose={closeColumnMenu}
      >
        <MenuItem
          disabled={menuSortDesc === false}
          onClick={() => {
            if (menuField) setSorting({ id: menuField, desc: false })
            closeColumnMenu()
          }}
        >
          <ListItemIcon>
            <ArrowUpwardRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {t('connections.components.columnMenu.sortAsc')}
          </ListItemText>
        </MenuItem>
        <MenuItem
          disabled={menuSortDesc === true}
          onClick={() => {
            if (menuField) setSorting({ id: menuField, desc: true })
            closeColumnMenu()
          }}
        >
          <ListItemIcon>
            <ArrowDownwardRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {t('connections.components.columnMenu.sortDesc')}
          </ListItemText>
        </MenuItem>
        {menuSortDesc !== undefined && (
          <MenuItem
            onClick={() => {
              setSorting(null)
              closeColumnMenu()
            }}
          >
            <ListItemText inset>
              {t('connections.components.columnMenu.unsort')}
            </ListItemText>
          </MenuItem>
        )}
        <Divider />
        <MenuItem
          onClick={() => {
            const cell = columnMenu?.anchorEl.closest<HTMLElement>(
              '[data-header-field]',
            )
            if (menuField && cell) openFilterPanel(menuField, cell)
            closeColumnMenu()
          }}
        >
          <ListItemIcon>
            <FilterAltRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {t('connections.components.columnFilter.filter')}
          </ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem
          disabled={visibleColumns.length <= 1}
          onClick={() => {
            if (menuField) {
              if (sorting?.id === menuField) setSorting(null)
              setColumnVisibility(menuField, false)
            }
            closeColumnMenu()
          }}
        >
          <ListItemIcon>
            <VisibilityOffRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {t('connections.components.columnMenu.hide')}
          </ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            closeColumnMenu()
            onOpenColumnManager()
          }}
        >
          <ListItemIcon>
            <ViewColumnRounded fontSize="small" />
          </ListItemIcon>
          <ListItemText>
            {t('connections.components.columnManager.title')}
          </ListItemText>
        </MenuItem>
      </Menu>
      <ColumnFilterPanel
        anchorEl={filterPanel?.anchorEl ?? null}
        columns={filterColumns}
        items={columnFilters}
        focusId={filterPanel?.focusId ?? null}
        onChange={updateColumnFilters}
        onClose={closeFilterPanel}
      />
      <ConnectionColumnManager
        open={columnManagerOpen}
        columns={managerColumns}
        onClose={onCloseColumnManager}
        onOrderChange={handleManagerOrderChange}
        onReset={handleResetColumns}
      />
    </>
  )
}

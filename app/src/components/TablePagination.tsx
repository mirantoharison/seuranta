import { tr } from '@/lib/i18n'
// Pagination reprise de Nemo (client/src/components/ui-custom/TablePagination.tsx), sans i18n : libellés en français.
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type PageItem = number | "ellipsis"

/** How many pages around the current one are always shown. */
const WINDOW_RADIUS = 2
/** How many round-number landmarks (10, 20, 30…) are offered on each side of the window. */
const LANDMARKS_PER_SIDE = 3

/**
 * The pages to show as buttons, with ellipses where pages are skipped.
 *
 * Beside the first and last pages and a window around the current one, a few round
 * landmarks let a long list be crossed in a few clicks — e.g. on page 1 of 100:
 * `1 2 3 4 5 … 10 … 20 … 30 … 100`. The landmark step grows with the list (10 up to
 * 999 pages, 100 up to 9 999…) so the bar keeps the same width.
 *
 * @param page - The current page, 1-based.
 * @param totalPages - The number of pages, at least 1.
 * @returns The page numbers in order, with `"ellipsis"` between non-adjacent ones.
 */
function getPageItems(page: number, totalPages: number): PageItem[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)

  // IMPORTANT : the window keeps 5 pages even at the edges, so the bar does not
  // shrink to "1 2 3 … 100" on page 1 (as in the design).
  const windowSize = WINDOW_RADIUS * 2 + 1
  let start = Math.max(1, page - WINDOW_RADIUS)
  const end = Math.min(totalPages, start + windowSize - 1)
  start = Math.max(1, end - windowSize + 1)

  const pages = new Set<number>([1, totalPages])
  for (let p = start; p <= end; p++) pages.add(p)

  const step = Math.max(10, 10 ** (Math.floor(Math.log10(totalPages)) - 1))
  for (let i = 0, p = (Math.floor(end / step) + 1) * step; i < LANDMARKS_PER_SIDE && p < totalPages; i++, p += step) pages.add(p)
  for (let i = 0, p = (Math.ceil(start / step) - 1) * step; i < LANDMARKS_PER_SIDE && p > 1; i++, p -= step) pages.add(p)

  const sorted = [...pages].sort((a, b) => a - b)
  const items: PageItem[] = []
  sorted.forEach((p, i) => {
    const previous = sorted[i - 1]
    // A gap of exactly one page shows that page rather than an ellipsis as wide as it.
    if (previous !== undefined && p - previous === 2) items.push(previous + 1)
    else if (previous !== undefined && p - previous > 2) items.push("ellipsis")
    items.push(p)
  })
  return items
}

interface TablePaginationProps {
  /** The current page, 1-based. */
  page: number
  totalPages: number
  onPageChange: (page: number) => void
  /** Disables every button, e.g. while the next page is being fetched. */
  disabled?: boolean
  className?: string
}

/**
 * The page bar under a table: previous, numbered pages with ellipses, next.
 * The current page is filled (`default` variant), the others are `outline`.
 */
export function TablePagination({ page, totalPages, onPageChange, disabled = false, className }: TablePaginationProps) {
  const total = Math.max(1, totalPages)
  const current = Math.min(Math.max(1, page), total)
  const go = (p: number) => {
    if (p !== current && p >= 1 && p <= total) onPageChange(p)
  }

  return (
    <nav aria-label={"Pagination"} className={cn("inline-flex flex-wrap items-center justify-center gap-1.5", className)}>
      <Button
        variant="outline"
        size="icon"
        onClick={() => go(current - 1)}
        disabled={disabled || current === 1}
        aria-label={tr('Page précédente', 'Previous page')}
      >
        <ChevronLeft />
      </Button>
      {getPageItems(current, total).map((item, i) =>
        item === "ellipsis" ? (
          <span key={`ellipsis-${i}`} aria-hidden className="flex size-7 items-center justify-center text-muted-foreground">
            <MoreHorizontal className="size-3.5" />
          </span>
        ) : (
          <Button
            key={item}
            variant={item === current ? "default" : "outline"}
            size="default"
            className="min-w-7 px-1.5 tabular-nums"
            onClick={() => go(item)}
            disabled={disabled && item !== current}
            aria-label={`Page ${item}`}
            aria-current={item === current ? "page" : undefined}
          >
            {item}
          </Button>
        )
      )}
      <Button
        variant="outline"
        size="icon"
        onClick={() => go(current + 1)}
        disabled={disabled || current === total}
        aria-label={tr('Page suivante', 'Next page')}
      >
        <ChevronRight />
      </Button>
    </nav>
  )
}

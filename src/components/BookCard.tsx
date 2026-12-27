import clsx from 'clsx'
import { Eye, Heart, MapPin, Phone } from 'lucide-react'
import { CONDITION_LABELS, EXCHANGE_LABELS, STATUS_LABELS } from '../lib/constants'
import { formatDistance } from '../lib/geo'
import { ILLUSTRATIONS } from '../lib/images'
import type { BookWithDistance } from '../types/book'
import { Button } from './Button'
import { ImageWithSkeleton } from './ImageWithSkeleton'

interface BookCardProps {
  book: BookWithDistance
  onAction?: () => void
  actionLabel?: string
  compact?: boolean
  isFavorite?: boolean
  onFavorite?: () => void
  onPreview?: () => void
  priority?: boolean
}

export function BookCard({
  book,
  onAction,
  actionLabel = 'Xem chi tiết',
  compact,
  isFavorite = false,
  onFavorite,
  onPreview,
  priority = false,
}: BookCardProps) {
  const hasDirectContact = Boolean(book.contactPhone || book.contactEmail || book.contactZaloUrl || book.contactMessengerUrl)

  return (
    <article
      className={clsx(
        'glass-card book-card group flex flex-col overflow-hidden rounded-card transition-[border-color,box-shadow,transform] duration-200 ease-out lg:rounded-card-lg',
        'w-full',
      )}
    >
      <div className={clsx(
        'book-cover-stage relative overflow-hidden bg-[rgb(var(--color-interactive-surface)/.8)]',
        compact ? 'aspect-[4/3]' : 'aspect-[3/4]',
      )}>
        <BookCardCover
          key={`${book.id}:${book.imageUrls[0] ?? ''}`}
          bookId={book.id}
          imageUrls={book.imageUrls}
          title={book.title}
          compact={compact}
          priority={priority}
        />
        <span className="absolute left-3 top-3 rounded-full border border-accent-yellow/30 bg-dark-secondary/90 px-3 py-1 text-xs font-semibold text-accent-yellow shadow-sm backdrop-blur-md">
          {EXCHANGE_LABELS[book.exchangeType]}
        </span>
        <span className="absolute right-3 top-3 rounded-full border border-glass/10 bg-dark-secondary/85 px-2.5 py-1 text-xs font-medium text-text-primary shadow-sm backdrop-blur-sm">
          {STATUS_LABELS[book.status]}
        </span>
        {onPreview && (
          <button
            type="button"
            data-sound="open"
            aria-label={`Xem nhanh ${book.title}`}
            onClick={(event) => { event.stopPropagation(); onPreview() }}
            className="absolute bottom-3 left-3 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-glass/15 bg-dark-secondary/90 px-3 text-xs font-semibold text-text-primary shadow-lg backdrop-blur-sm transition-colors hover:bg-dark-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            Xem nhanh
          </button>
        )}
        {onFavorite && (
          <button
            type="button"
            data-sound="favorite"
            aria-label={isFavorite ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'}
            aria-pressed={isFavorite}
            onClick={(event) => { event.stopPropagation(); onFavorite() }}
            className="absolute bottom-3 right-3 rounded-full border border-glass/15 bg-dark-secondary/90 p-2 text-text-primary shadow-sm backdrop-blur-sm transition-transform hover:scale-110 active:scale-95 hover:text-accent-rose focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow"
          >
            <Heart className={`h-4 w-4 ${isFavorite ? 'animate-book-favorite-pop fill-accent-rose text-accent-rose' : ''}`} />
          </button>
        )}
      </div>

      <div className={clsx('flex flex-1 flex-col', compact ? 'p-3' : 'p-4')}>
        <h3 className={clsx('mb-1 line-clamp-2 font-bold leading-snug text-text-primary', compact && 'text-sm')}>{book.title}</h3>
        {book.author && (
          <p className="mb-2 line-clamp-1 text-sm text-text-muted">{book.author}</p>
        )}
        <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full bg-[rgb(var(--color-interactive-surface)/.9)] px-2.5 py-1 text-text-muted">{book.category}</span>
          <span className="rounded-full bg-[rgb(var(--color-interactive-surface)/.9)] px-2.5 py-1 text-text-muted">
            {CONDITION_LABELS[book.condition]}
          </span>
        </div>
        <div className="mt-auto space-y-2 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
            <span className="truncate">
              Người đăng: <span className="font-medium text-text-primary">{book.ownerName}</span>
            </span>
            {!compact && hasDirectContact && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-teal/10 px-2 py-0.5 text-[11px] font-medium text-accent-teal">
                <Phone className="h-3 w-3" aria-hidden="true" />
                Có liên hệ
              </span>
            )}
          </div>
          {book.distanceMeters !== undefined && (
            <p className="flex items-center gap-1 text-xs text-accent-teal">
              <MapPin className="h-3 w-3" aria-hidden="true" />
              {formatDistance(book.distanceMeters)}
            </p>
          )}
          {onAction && (
            <Button variant="outline" size="sm" className="w-full focus-visible:ring-2" onClick={onAction}>
              {actionLabel}
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}

function BookCardCover({
  bookId,
  imageUrls,
  title,
  compact,
  priority,
}: {
  bookId: string
  imageUrls: string[]
  title: string
  compact?: boolean
  priority: boolean
}) {
  const imageUrl = imageUrls[0]?.trim() || ILLUSTRATIONS.defaultCover

  return (
    <div id={`book-cover-${bookId}`} className="h-full w-full">
      <ImageWithSkeleton
        src={imageUrl}
        fallbackSrc={ILLUSTRATIONS.defaultCover}
        alt={`Bìa sách ${title}`}
        width={600}
        height={800}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : 'auto'}
        onError={(event) => {
          const defaultCoverUrl = new URL(ILLUSTRATIONS.defaultCover, document.baseURI).href
          if (
            import.meta.env.DEV &&
            imageUrl !== ILLUSTRATIONS.defaultCover &&
            event.currentTarget.currentSrc !== defaultCoverUrl
          ) {
            console.warn('[Booki] Book cover URL failed to load; showing the fallback cover.', { bookId })
          }
        }}
        sizes={compact
          ? '(max-width: 420px) 92vw, (max-width: 1024px) 46vw, 360px'
          : '(max-width: 640px) 92vw, (max-width: 1280px) 44vw, 360px'}
        wrapperClassName={compact ? 'mx-auto h-full w-full p-3' : 'h-full w-full'}
        className={clsx(
          'book-card-cover h-full w-full rounded-xl transition-transform duration-300 motion-reduce:transition-none',
          compact ? 'object-contain' : 'object-cover',
        )}
      />
    </div>
  )
}

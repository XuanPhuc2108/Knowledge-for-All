import clsx from 'clsx'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useReducedMotion } from '../hooks/useReducedMotion'
import { BOOK_CATEGORIES } from '../lib/constants'
import { validateBookForm } from '../lib/validation'
import type { BookCondition, CreateBookInput, ExchangeType } from '../types/book'
import { Button } from './Button'
import { BookiSelect } from './BookiSelect'

interface BookFormProps {
  initial?: Partial<CreateBookInput>
  onSubmit: (data: CreateBookInput) => Promise<void>
  useLocation?: boolean
  locationEnabled?: boolean
  imageUrls: string[]
  onImageCapture: (url: string) => void
  submitLabel?: string
  isSubmitting?: boolean
  cameraSlot: React.ReactNode
}

const OTHER_CATEGORY_LABEL = 'Khác'
const OTHER_CATEGORY_VALUE = '__other__'
const CATEGORY_OPTIONS = BOOK_CATEGORIES.filter((category) => category !== OTHER_CATEGORY_LABEL)

const liquidControlClass = clsx(
  'field-control px-4 py-3 text-sm',
  'transition-[border-color,background-color,box-shadow] duration-150',
  'placeholder:text-text-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow',
)

function getInitialCategoryState(category?: string) {
  if (!category) return { choice: '', custom: '' }
  if ((BOOK_CATEGORIES as readonly string[]).includes(category)) {
    return { choice: category, custom: '' }
  }
  return { choice: OTHER_CATEGORY_VALUE, custom: category }
}

export function BookForm({
  initial,
  onSubmit,
  useLocation: useLoc = false,
  locationEnabled = false,
  imageUrls,
  submitLabel = 'Đăng sách',
  isSubmitting = false,
  cameraSlot,
}: BookFormProps) {
  const initialCategory = getInitialCategoryState(initial?.category)
  const [categoryChoice, setCategoryChoice] = useState(initialCategory.choice)
  const [customCategory, setCustomCategory] = useState(initialCategory.custom)
  const [condition, setCondition] = useState<BookCondition>(initial?.condition ?? 'good')
  const [exchangeType, setExchangeType] = useState<ExchangeType>(initial?.exchangeType ?? 'share')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const categoryLabel = categoryChoice === OTHER_CATEGORY_VALUE
    ? OTHER_CATEGORY_LABEL
    : categoryChoice
  const updateCategory = (value: string) => {
    setCategoryChoice(value)
    if (value !== OTHER_CATEGORY_VALUE) setCustomCategory('')
    setFieldErrors((current) => {
      if (!current.category) return current
      const next = { ...current }
      delete next.category
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (isSubmitting) return
    const fd = new FormData(e.currentTarget)
    const selectedCategory = fd.get('category') as string
    const data = {
      title: fd.get('title') as string,
      author: (fd.get('author') as string) || undefined,
      category: selectedCategory === OTHER_CATEGORY_VALUE ? customCategory.trim() : selectedCategory,
      condition: fd.get('condition') as BookCondition,
      exchangeType: fd.get('exchangeType') as ExchangeType,
      description: fd.get('description') as string,
      contactPhone: (fd.get('contactPhone') as string).trim() || undefined,
      contactEmail: (fd.get('contactEmail') as string).trim().toLowerCase() || undefined,
      contactZaloUrl: (fd.get('contactZaloUrl') as string).trim() || undefined,
      contactMessengerUrl: (fd.get('contactMessengerUrl') as string).trim() || undefined,
    }

    const errors = validateBookForm(data)
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      setSubmitError('Vui lòng kiểm tra lại các trường được đánh dấu bên dưới.')
      return
    }
    setFieldErrors({})
    setSubmitError(null)

    try {
      await onSubmit({
        ...data,
        imageUrls,
        ...(useLoc && locationEnabled ? {} : {}),
      })
    } catch (cause) {
      console.error('Book form submission failed', cause)
      setSubmitError('Chưa đăng sách được. Thông tin bạn nhập vẫn được giữ lại.')
    }
  }

  return (
    <form noValidate onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
      {cameraSlot}

      {submitError && (
        <p id="form-errors" className="rounded-xl border border-accent-rose/25 bg-accent-rose/10 p-3 text-sm text-accent-rose" role="alert">
          {submitError}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tên sách *" name="title" defaultValue={initial?.title} placeholder="Tên sách của bạn" required error={fieldErrors.title} />
        <Field label="Tác giả" name="author" defaultValue={initial?.author} placeholder="Tác giả" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="category" className="mb-1.5 block text-sm font-medium text-text-primary">
            Thể loại *
          </label>
          <CategoryDropdown
            id="category"
            value={categoryChoice}
            label={categoryLabel}
            onChange={updateCategory}
          />
          {fieldErrors.category && categoryChoice !== OTHER_CATEGORY_VALUE && (
            <p role="alert" className="mt-1 text-xs text-accent-rose">{fieldErrors.category}</p>
          )}

          {categoryChoice === OTHER_CATEGORY_VALUE && (
            <div className="mt-3">
              <label htmlFor="customCategory" className="mb-1.5 block text-sm font-medium text-text-primary">
                Nhập thể loại *
              </label>
              <input
                id="customCategory"
                type="text"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="Ví dụ: Tâm lý học, Nghệ thuật..."
                required
                className={liquidControlClass}
              />
              {fieldErrors.category && (
                <p role="alert" className="mt-1 text-xs text-accent-rose">{fieldErrors.category}</p>
              )}
            </div>
          )}
        </div>

        <div>
          <label htmlFor="condition" className="mb-1.5 block text-sm font-medium text-text-primary">
            Tình trạng *
          </label>
          <BookiSelect
            id="condition"
            name="condition"
            value={condition}
            onChange={(value) => setCondition(value as BookCondition)}
            ariaLabel="Chọn tình trạng sách"
            className="w-full"
            options={[
              { value: 'new', label: 'Mới' },
              { value: 'good', label: 'Tốt' },
              { value: 'used', label: 'Đã dùng' },
              { value: 'old', label: 'Cũ' },
            ]}
          />
          {fieldErrors.condition && <p role="alert" className="mt-1 text-xs text-accent-rose">{fieldErrors.condition}</p>}
        </div>
      </div>

      <div>
        <label htmlFor="exchangeType" className="mb-1.5 block text-sm font-medium text-text-primary">
          Hình thức *
        </label>
        <BookiSelect
          id="exchangeType"
          name="exchangeType"
          value={exchangeType}
          onChange={(value) => setExchangeType(value as ExchangeType)}
          ariaLabel="Chọn hình thức chia sẻ sách"
          className="w-full"
          options={[
            { value: 'share', label: 'Chia sẻ' },
            { value: 'exchange', label: 'Trao đổi' },
            { value: 'borrow', label: 'Cho mượn' },
          ]}
        />
        {fieldErrors.exchangeType && <p role="alert" className="mt-1 text-xs text-accent-rose">{fieldErrors.exchangeType}</p>}
      </div>

      <div>
        <label htmlFor="description" className="mb-1.5 block text-sm font-medium text-text-primary">
          Mô tả sách (không bắt buộc)
        </label>
        <textarea
          id="description"
          name="description"
          rows={4}
          defaultValue={initial?.description}
          placeholder="Thêm một vài thông tin về cuốn sách nếu bạn muốn..."
          className={clsx(liquidControlClass, 'resize-none')}
        />
      </div>

      <div className="space-y-3 rounded-2xl border border-glass/10 bg-[rgb(var(--color-interactive-surface)/.65)] p-4 sm:p-5">
        <div>
          <p className="text-sm font-semibold text-text-primary">Thông tin liên hệ trên bài đăng</p>
          <p className="mt-1 text-xs text-text-muted">
            Không bắt buộc; chỉ hiển thị công khai nếu bạn nhập vào bên dưới.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Số điện thoại"
            name="contactPhone"
            defaultValue={initial?.contactPhone}
            placeholder="0901234567"
            type="tel"
            error={fieldErrors.contactPhone}
          />
          <Field
            label="Email liên hệ"
            name="contactEmail"
            defaultValue={initial?.contactEmail}
            placeholder="ban@email.com"
            type="email"
            error={fieldErrors.contactEmail}
          />
          <Field
            label="Link Zalo"
            name="contactZaloUrl"
            defaultValue={initial?.contactZaloUrl}
            placeholder="https://zalo.me/..."
            type="url"
            error={fieldErrors.contactZaloUrl}
          />
          <Field
            label="Link Messenger"
            name="contactMessengerUrl"
            defaultValue={initial?.contactMessengerUrl}
            placeholder="https://m.me/..."
            type="url"
            error={fieldErrors.contactMessengerUrl}
          />
        </div>
      </div>

      {locationEnabled && (
        <label className="flex items-center gap-3 text-sm text-text-muted">
          <input type="checkbox" name="useLocation" defaultChecked className="h-4 w-4 rounded accent-accent-yellow" />
          Dùng vị trí hiện tại cho sách này
        </label>
      )}

      <Button
        type="submit"
        disabled={isSubmitting}
        aria-busy={isSubmitting}
        className="w-full disabled:cursor-wait"
      >
        {submitLabel}
      </Button>
    </form>
  )
}

function CategoryDropdown({
  id,
  value,
  label,
  onChange,
}: {
  id: string
  value: string
  label: string
  onChange: (value: string) => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [openUp, setOpenUp] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const prefersReducedMotion = useReducedMotion()
  const options = [
    { label: 'Chọn thể loại', value: '', disabled: true },
    ...CATEGORY_OPTIONS.map((category) => ({ label: category, value: category })),
    { label: OTHER_CATEGORY_LABEL, value: OTHER_CATEGORY_VALUE },
  ]
  const selectedIndex = options.findIndex((option) => option.value === value)
  const enabledIndices = options.flatMap((option, index) => option.disabled ? [] : [index])

  useEffect(() => {
    if (!open) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [open])

  const showOptions = () => {
    const rect = triggerRef.current?.getBoundingClientRect()
    const roomBelow = rect ? window.innerHeight - rect.bottom : window.innerHeight
    const roomAbove = rect?.top ?? 0
    setOpenUp(roomBelow < Math.min(224, window.innerHeight * 0.4) && roomAbove > roomBelow)
    setActiveIndex(
      selectedIndex >= 0 && !options[selectedIndex].disabled
        ? selectedIndex
        : enabledIndices[0],
    )
    setOpen(true)
  }

  const chooseOption = (option: (typeof options)[number]) => {
    onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        showOptions()
        return
      }
      const direction = event.key === 'ArrowDown' ? 1 : -1
      const currentPosition = enabledIndices.indexOf(activeIndex)
      const nextPosition = (currentPosition + direction + enabledIndices.length) % enabledIndices.length
      setActiveIndex(enabledIndices[nextPosition])
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      if (!open) showOptions()
      setActiveIndex(event.key === 'Home' ? enabledIndices[0] : enabledIndices[enabledIndices.length - 1])
      return
    }
    if ((event.key === 'Enter' || event.key === ' ') && open) {
      event.preventDefault()
      if (!options[activeIndex].disabled) chooseOption(options[activeIndex])
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <input type="hidden" name="category" value={value} />
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-options`}
        aria-activedescendant={open ? `${id}-option-${activeIndex}` : undefined}
        aria-required="true"
        onClick={() => (open ? setOpen(false) : showOptions())}
        onKeyDown={handleKeyDown}
        className={clsx(
          liquidControlClass,
          'flex min-h-12 items-center justify-between gap-3 text-left',
          'focus-visible:border-accent-yellow/60 focus-visible:ring-2 focus-visible:ring-accent-yellow/25',
          open && 'border-accent-yellow/40',
        )}
      >
        <span className={value ? 'text-text-primary' : 'text-text-muted'}>{label || 'Chọn thể loại'}</span>
        <ChevronDown
          aria-hidden="true"
          className={clsx(
            'h-4 w-4 shrink-0 text-text-muted transition-transform duration-150',
            open && 'rotate-180 text-accent-yellow',
          )}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={`${id}-options`}
            role="listbox"
            aria-labelledby={id}
            initial={prefersReducedMotion ? false : { opacity: 0, y: openUp ? 4 : -4, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0, y: openUp ? 4 : -4, scale: 0.99 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.14, ease: 'easeOut' }}
            className={clsx(
              'absolute z-50 max-h-[min(14rem,40dvh)] w-full overflow-y-auto overscroll-contain',
              'rounded-xl border border-glass/10 bg-[rgb(var(--color-dark-secondary)/.97)] p-1.5',
              'shadow-[0_16px_36px_rgb(0_0_0_/_0.28)] backdrop-blur-xl',
              openUp ? 'bottom-full mb-2' : 'top-full mt-2',
            )}
          >
            {options.map((option, index) => {
              const selected = option.value === value
              const active = index === activeIndex
              return (
                <div
                  key={option.value}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={option.disabled || undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => { if (!option.disabled) chooseOption(option) }}
                  className={clsx(
                    'flex min-h-10 items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm',
                    'transition-[background-color,color] duration-150',
                    option.disabled
                      ? 'cursor-default text-text-muted'
                      : 'cursor-pointer',
                    selected
                      ? 'bg-accent-yellow/[0.11] font-medium text-accent-yellow'
                      : !option.disabled && 'text-text-primary',
                    active && !selected && 'bg-accent-yellow/[0.07]',
                  )}
                >
                  <span>{option.label}</span>
                  {selected && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-yellow" />}
                </div>
              )
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Field({
  label,
  name,
  defaultValue,
  placeholder,
  required,
  type = 'text',
  error,
}: {
  label: string
  name: string
  defaultValue?: string
  placeholder?: string
  required?: boolean
  type?: string
  error?: string
}) {
  return (
    <div>
      <label htmlFor={name} className="mb-1.5 block text-sm font-medium text-text-primary">
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        defaultValue={defaultValue}
        placeholder={placeholder}
        required={required}
        aria-invalid={Boolean(error)}
        className={liquidControlClass}
      />
      {error && <p role="alert" className="mt-1 text-xs text-accent-rose">{error}</p>}
    </div>
  )
}

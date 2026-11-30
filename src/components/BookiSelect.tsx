import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface BookiSelectOption {
  label: string
  value: string
}

interface BookiSelectProps {
  value: string
  options: BookiSelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  id?: string
  name?: string
  className?: string
  disabled?: boolean
}

export function BookiSelect({
  value,
  options,
  onChange,
  ariaLabel,
  id,
  name,
  className = '',
  disabled = false,
}: BookiSelectProps) {
  const generatedId = useId()
  const listboxId = `${generatedId}-options`
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [openUp, setOpenUp] = useState(false)
  const [menuPosition, setMenuPosition] = useState<{
    left: number
    top: number
    width: number
    maxHeight: number
  } | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const reduceMotion = useReducedMotion()
  const selectedIndex = options.findIndex((option) => option.value === value)
  const selected = options[selectedIndex]

  useEffect(() => {
    if (!open) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node
        && !rootRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)
      ) {
        setOpen(false)
      }
    }
    const closeOnViewportChange = () => setOpen(false)
    const closeOnFocusChange = (event: FocusEvent) => {
      if (
        event.target instanceof Node
        && !rootRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)
      ) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('focusin', closeOnFocusChange)
    window.addEventListener('resize', closeOnViewportChange)
    document.addEventListener('scroll', closeOnViewportChange, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('focusin', closeOnFocusChange)
      window.removeEventListener('resize', closeOnViewportChange)
      document.removeEventListener('scroll', closeOnViewportChange, true)
    }
  }, [open])

  const openOptions = () => {
    if (disabled || options.length === 0) return
    const rect = triggerRef.current?.getBoundingClientRect()
    const roomBelow = rect ? window.innerHeight - rect.bottom : window.innerHeight
    const roomAbove = rect?.top ?? 0
    const maxHeight = Math.min(288, window.innerHeight * 0.45)
    const shouldOpenUp = roomBelow < maxHeight + 8 && roomAbove > roomBelow
    const availableSpace = shouldOpenUp ? roomAbove - 16 : roomBelow - 16
    const actualMaxHeight = Math.max(96, Math.min(maxHeight, availableSpace))
    setOpenUp(shouldOpenUp)
    if (rect) {
      setMenuPosition({
        left: rect.left,
        top: shouldOpenUp
          ? Math.max(8, rect.top - actualMaxHeight - 8)
          : Math.min(rect.bottom + 8, window.innerHeight - actualMaxHeight - 8),
        width: rect.width,
        maxHeight: actualMaxHeight,
      })
    }
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
    window.requestAnimationFrame(() => menuRef.current?.focus())
  }

  const chooseOption = (index: number) => {
    const option = options[index]
    if (!option) return
    onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openOptions()
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      openOptions()
      setActiveIndex(event.key === 'Home' ? 0 : options.length - 1)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) setOpen(false)
      else openOptions()
    }
  }

  const handleListboxKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((current) => (current + direction + options.length) % options.length)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      setActiveIndex(event.key === 'Home' ? 0 : options.length - 1)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      chooseOption(activeIndex)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
  }

  return (
    <div ref={rootRef} className={`relative min-w-36 ${className}`}>
      {name && <input type="hidden" name={name} value={value} disabled={disabled} />}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? setOpen(false) : openOptions())}
        onKeyDown={handleTriggerKeyDown}
        className="field-control flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-[border-color,background-color,box-shadow] duration-150 hover:border-accent-yellow/30 focus-visible:border-accent-yellow/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-yellow/20 disabled:cursor-not-allowed disabled:opacity-55"
      >
        <span className="truncate">{selected?.label ?? options[0]?.label ?? 'Chọn một mục'}</span>
        <ChevronDown
          aria-hidden="true"
          className={`h-4 w-4 shrink-0 text-text-muted transition-transform duration-150 ${open ? 'rotate-180 text-accent-yellow' : ''}`}
        />
      </button>

      {menuPosition && createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              tabIndex={-1}
              aria-activedescendant={`${listboxId}-option-${activeIndex}`}
              aria-label={ariaLabel}
              onKeyDown={handleListboxKeyDown}
              initial={{ opacity: 0, y: reduceMotion ? 0 : (openUp ? 2 : -2), scale: reduceMotion ? 1 : 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: reduceMotion ? 0 : (openUp ? 2 : -2), scale: reduceMotion ? 1 : 0.98 }}
              transition={{ duration: 0.14, ease: 'easeOut' }}
              style={{
                position: 'fixed',
                left: menuPosition.left,
                top: menuPosition.top,
                width: menuPosition.width,
                maxHeight: menuPosition.maxHeight,
                zIndex: 100,
              }}
              className="overflow-y-auto overscroll-contain rounded-[13px] border border-glass/10 bg-[rgb(var(--color-dark-secondary)/.97)] p-1.5 shadow-[0_18px_42px_rgb(0_0_0_/_0.3)] backdrop-blur-xl"
            >
              {options.map((option, index) => {
                const isSelected = option.value === value
                const isActive = index === activeIndex
                return (
                  <div
                    key={option.value}
                    id={`${listboxId}-option-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => chooseOption(index)}
                    className={`flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm transition-[background-color,color] duration-150 ${
                      isSelected
                        ? 'bg-accent-yellow/[0.11] font-semibold text-accent-yellow'
                        : isActive
                          ? 'bg-accent-yellow/[0.07] text-text-primary'
                          : 'text-text-muted hover:bg-accent-yellow/[0.07] hover:text-text-primary'
                    }`}
                  >
                    <span>{option.label}</span>
                    {isSelected && <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-accent-yellow" />}
                  </div>
                )
              })}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  )
}

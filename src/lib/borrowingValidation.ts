export type BorrowingFieldKey =
  | 'title'
  | 'author'
  | 'isbn'
  | 'cover_image'
  | 'description'
  | 'desired_start_date'
  | 'duration_days'
  | 'expected_return_date'
  | 'pickup_area'
  | 'notes'

export interface BorrowingFormValues {
  title: string
  author: string
  isbn: string
  description: string
  desiredStartDate: string
  durationDays: string
  expectedReturnDate: string
  pickupArea: string
  notes: string
}

export function getTodayVietnamDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

export function parseIsoDateKey(value: string): { year: number; month: number; day: number; utcMs: number } | null {
  const trimmed = value.trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utcMs = Date.UTC(year, month - 1, day)
  const check = new Date(utcMs)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return { year, month, day, utcMs }
}

export function addDaysToDateKey(key: string, days: number): string | null {
  const parsed = parseIsoDateKey(key)
  if (!parsed) return null
  const date = new Date(parsed.utcMs + days * 86_400_000)
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

export function diffDateKeysDays(startKey: string, endKey: string): number | null {
  const start = parseIsoDateKey(startKey)
  const end = parseIsoDateKey(endKey)
  if (!start || !end) return null
  return Math.round((end.utcMs - start.utcMs) / 86_400_000)
}

export function validateBorrowingRequestForm(
  values: BorrowingFormValues,
  options: { allowPastStart?: boolean; todayKey?: string; coverFile?: File | null } = {},
): {
  errors: Partial<Record<BorrowingFieldKey, string>>
  parsed: {
    title: string
    author: string
    isbn: string
    description: string
    desiredStartDate: string | null
    durationDays: number | null
    expectedReturnDate: string | null
    pickupArea: string
    notes: string
  }
} {
  const errors: Partial<Record<BorrowingFieldKey, string>> = {}
  const todayKey = options.todayKey ?? getTodayVietnamDateKey()
  const title = values.title.trim()
  const author = values.author.trim()
  const isbn = values.isbn.trim()
  const description = values.description.trim()
  const desiredStartRaw = values.desiredStartDate.trim()
  const durationRaw = values.durationDays.trim()
  const expectedReturnRaw = values.expectedReturnDate.trim()
  const pickupArea = values.pickupArea.trim()
  const notes = values.notes.trim()

  if (title.length < 2) {
    errors.title = 'Nhập tên sách tối thiểu 2 ký tự (trường bắt buộc).'
  } else if (title.length > 200) {
    errors.title = 'Tên sách tối đa 200 ký tự.'
  }

  if (author.length > 200) errors.author = 'Tên tác giả tối đa 200 ký tự.'
  if (isbn.length > 32) errors.isbn = 'Mã ISBN tối đa 32 ký tự.'
  if (description.length > 1000) errors.description = 'Mô tả thêm tối đa 1000 ký tự.'
  if (pickupArea.length > 200) errors.pickup_area = 'Khu vực nhận sách tối đa 200 ký tự.'
  if (notes.length > 1000) errors.notes = 'Ghi chú thêm tối đa 1000 ký tự.'

  if (options.coverFile) {
    if (!['image/webp', 'image/jpeg', 'image/png'].includes(options.coverFile.type)) {
      errors.cover_image = 'Ảnh bìa chỉ hỗ trợ định dạng JPG, PNG hoặc WebP.'
    } else if (options.coverFile.size > 5 * 1024 * 1024) {
      errors.cover_image = 'Ảnh bìa không được vượt quá 5 MB.'
    }
  }

  let parsedStart: string | null = null
  if (desiredStartRaw) {
    if (!parseIsoDateKey(desiredStartRaw)) {
      errors.desired_start_date = 'Ngày muốn bắt đầu không hợp lệ. Hãy chọn lại theo định dạng ngày.'
    } else if (!options.allowPastStart && desiredStartRaw < todayKey) {
      errors.desired_start_date = 'Ngày muốn bắt đầu không thể ở quá khứ. Hãy chọn từ hôm nay trở đi.'
    } else {
      parsedStart = desiredStartRaw
    }
  }

  let parsedDuration: number | null = null
  if (durationRaw) {
    if (!/^\d+$/.test(durationRaw)) {
      errors.duration_days = 'Số ngày dự kiến phải là số nguyên dương từ 1 đến 365.'
    } else {
      const numeric = Number(durationRaw)
      if (!Number.isInteger(numeric) || numeric < 1 || numeric > 365) {
        errors.duration_days = 'Số ngày dự kiến phải nằm trong khoảng từ 1 đến 365 ngày.'
      } else {
        parsedDuration = numeric
      }
    }
  }

  let parsedReturn: string | null = null
  if (expectedReturnRaw) {
    if (!parseIsoDateKey(expectedReturnRaw)) {
      errors.expected_return_date = 'Ngày dự kiến trả không hợp lệ. Hãy chọn lại ngày hợp lệ.'
    } else if (parsedStart) {
      if (expectedReturnRaw <= parsedStart) {
        errors.expected_return_date = 'Ngày dự kiến trả phải sau ngày muốn bắt đầu ít nhất 1 ngày.'
      } else {
        parsedReturn = expectedReturnRaw
      }
    } else if (!options.allowPastStart && expectedReturnRaw <= todayKey) {
      errors.expected_return_date = 'Ngày dự kiến trả phải sau ngày hôm nay.'
    } else {
      parsedReturn = expectedReturnRaw
    }
  }

  if (parsedStart && parsedDuration !== null && parsedReturn) {
    const actualDays = diffDateKeysDays(parsedStart, parsedReturn)
    if (actualDays !== null && actualDays !== parsedDuration) {
      errors.expected_return_date = `Ngày dự kiến trả (cách ngày bắt đầu ${actualDays} ngày) đang mâu thuẫn với số ngày dự kiến (${parsedDuration} ngày). Hãy chỉnh lại cho khớp hoặc xóa một trong hai ô.`
      if (!errors.duration_days) {
        errors.duration_days = `Đang lệch với khoảng ngày bắt đầu → trả (${actualDays} ngày).`
      }
    }
  }

  return {
    errors,
    parsed: {
      title,
      author,
      isbn,
      description,
      desiredStartDate: parsedStart,
      durationDays: parsedDuration,
      expectedReturnDate: parsedReturn,
      pickupArea,
      notes,
    },
  }
}

export function validateBorrowingOfferForm(input: {
  bookId: string
  startDate: string
  endDate: string
  message: string
  todayKey?: string
}): Partial<Record<'book_id' | 'offered_start_date' | 'offered_end_date' | 'message', string>> {
  const errors: Partial<Record<'book_id' | 'offered_start_date' | 'offered_end_date' | 'message', string>> = {}
  const todayKey = input.todayKey ?? getTodayVietnamDateKey()

  if (!input.bookId.trim()) {
    errors.book_id = 'Hãy chọn cuốn sách của bạn để cho mượn.'
  }
  if (!input.startDate.trim() || !parseIsoDateKey(input.startDate)) {
    errors.offered_start_date = 'Chọn ngày bắt đầu cho mượn hợp lệ.'
  } else if (input.startDate < todayKey) {
    errors.offered_start_date = 'Ngày bắt đầu cho mượn không thể ở quá khứ.'
  }
  if (!input.endDate.trim() || !parseIsoDateKey(input.endDate)) {
    errors.offered_end_date = 'Chọn ngày dự kiến nhận lại sách hợp lệ.'
  } else if (input.startDate && parseIsoDateKey(input.startDate) && input.endDate < input.startDate) {
    errors.offered_end_date = 'Ngày dự kiến nhận lại không thể trước ngày bắt đầu cho mượn.'
  }
  if (input.message.trim().length > 1000) {
    errors.message = 'Lời nhắn tối đa 1000 ký tự.'
  }
  return errors
}

export function validateLoanExtensionForm(input: {
  requestedDate: string
  expectedReturnDate: string
  reason: string
  todayKey?: string
}): Partial<Record<'requested_return_date' | 'reason', string>> {
  const errors: Partial<Record<'requested_return_date' | 'reason', string>> = {}
  const todayKey = input.todayKey ?? getTodayVietnamDateKey()

  if (!input.requestedDate.trim() || !parseIsoDateKey(input.requestedDate)) {
    errors.requested_return_date = 'Chọn ngày trả mới hợp lệ.'
  } else if (input.requestedDate <= todayKey) {
    errors.requested_return_date = 'Ngày trả mới phải sau hôm nay.'
  } else if (input.requestedDate <= input.expectedReturnDate.slice(0, 10)) {
    errors.requested_return_date = 'Ngày trả mới phải sau hạn trả hiện tại.'
  }
  if (input.reason.trim().length > 500) {
    errors.reason = 'Lý do gia hạn tối đa 500 ký tự.'
  }
  return errors
}

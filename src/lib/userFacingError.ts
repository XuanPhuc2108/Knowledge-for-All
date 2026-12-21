const TECHNICAL_ERROR_PATTERNS = [
  /schema cache/i,
  /could not find (?:the )?(?:table|relationship|column)/i,
  /relation .+ does not exist/i,
  /column .+ does not exist/i,
  /permission denied/i,
  /row-level security/i,
  /postgres|postgrest|supabase/i,
  /violates .+ constraint/i,
  /duplicate key/i,
  /invalid input syntax/i,
  /failed to fetch|networkerror/i,
  /jwt|bearer token/i,
  /^(?:pgrst|postgrest|22p02|235\d{2})\b/i,
  /^(?:failed|unable|unexpected|invalid|cannot|could not)\b/i,
  /stack trace| at [\w$.]+\s*\(/i,
  /oauth|provider.{0,30}not enabled|redirect uri|rate limit/i,
]

const SAFE_VIETNAMESE_MESSAGES = [
  'Xác nhận email bằng mã gửi đến hộp thư trước khi sử dụng tài khoản.',
  'Hãy xác nhận email bằng mã gửi đến hộp thư trước khi đăng nhập.',
  'Không thể xác nhận email bằng mã này.',
  'Email hoặc mật khẩu không đúng',
  'Email hoặc mật khẩu không đúng.',
  'Mật khẩu hiện tại không đúng',
  'Đăng nhập để lưu sách yêu thích',
  'Đang tải sách yêu thích, vui lòng thử lại.',
  'Bạn đã báo cáo sách này',
  'Tính năng xác nhận email hiện chưa khả dụng.',
  'Không tìm thấy tài khoản',
  'Không tìm thấy người dùng',
  'Không tìm thấy sách',
  'Không có quyền chỉnh sửa',
  'Không có quyền xóa',
  'Bạn không thể gửi đề nghị cho sách của mình.',
  'Không thể cập nhật đề nghị này.',
  'Không thể hủy đề nghị này.',
  'Tính năng xác nhận hoàn tất hiện chưa khả dụng.',
  'Tính năng gửi tin nhắn hiện chưa khả dụng.',
  'Tính năng gửi đánh giá hiện chưa khả dụng.',
  'Tính năng quản lý quyền thành viên hiện chưa khả dụng.',
  'Công cụ kiểm duyệt hiện chưa khả dụng.',
  'Chưa được cấu hình',
]

const KNOWN_DOMAIN_ERRORS: Record<string, string> = {
  'Book is not available': 'Sách này hiện không còn khả dụng.',
  'Cannot request your own book': 'Bạn không thể gửi đề nghị cho sách của mình.',
  'Not authorized to change this request': 'Bạn không có quyền cập nhật lời đề nghị này.',
  'Not authorized to cancel this request': 'Bạn không có quyền hủy lời đề nghị này.',
  'This interaction cannot be completed': 'Lượt kết nối này chưa thể xác nhận hoàn tất.',
  'A completed interaction is required to review': 'Chỉ có thể gửi phản hồi sau khi hai bên xác nhận hoàn tất.',
  'An active request already exists for this book': 'Bạn đã có một lời đề nghị đang chờ hoặc đang kết nối về sách này.',
  'A borrowing request for this book is already active': 'Cuốn sách đã có người gửi yêu cầu mượn đang chờ. Hãy xem lại lời nhắn trong BOOKI.',
  'Book is not available for borrowing': 'Cuốn sách này hiện không sẵn sàng để mượn.',
  'Title is required': 'Tên sách cần có ít nhất 2 ký tự.',
  'Invalid request title': 'Tên sách cần có từ 2 đến 200 ký tự.',
  'Invalid duration': 'Số ngày dự kiến mượn phải từ 1 đến 365 ngày.',
  'Invalid return date': 'Ngày dự kiến trả phải sau ngày muốn bắt đầu.',
  'Invalid offered period': 'Ngày dự kiến nhận lại phải từ ngày bắt đầu trở đi.',
  'Cannot offer to your own request': 'Bạn không thể tự gửi đề nghị cho yêu cầu của chính mình.',
  'Request is not open': 'Yêu cầu mượn này đã đóng hoặc đã có người được chọn.',
  'Only the book owner can make this offer': 'Chỉ chủ sách mới có thể gửi đề nghị cho cuốn sách này.',
  'An active offer already exists': 'Bạn đã gửi đề nghị cho cuốn sách này. Hãy tải lại danh sách để xem trạng thái mới nhất.',
  'Offer start date cannot be in the past': 'Ngày bắt đầu cho mượn không thể ở quá khứ.',
  'Offer is no longer pending': 'Đề nghị này không còn ở trạng thái chờ xử lý.',
  'This legacy offer has no specific book attached': 'Đề nghị cũ này chưa gắn cuốn sách cụ thể nên không thể chấp nhận.',
  'An active loan already exists': 'Yêu cầu này đã có phiếu mượn đang hoạt động.',
  'Only the requester can accept': 'Chỉ người tạo yêu cầu mới có thể chấp nhận đề nghị.',
  'Only the requester can manage this request': 'Chỉ người tạo yêu cầu mới có thể chỉnh sửa hoặc quản lý.',
  'Only an open request can be edited': 'Chỉ có thể chỉnh sửa yêu cầu đang mở.',
  'Only the lender can withdraw this offer': 'Chỉ người đề nghị cho mượn mới có thể rút đề nghị.',
  'Only a pending offer can be withdrawn': 'Chỉ có thể rút đề nghị đang chờ phản hồi.',
  'Only the requester can reject this offer': 'Chỉ người tạo yêu cầu mới có thể từ chối đề nghị.',
  'Only a pending offer can be rejected': 'Chỉ có thể từ chối đề nghị đang chờ phản hồi.',
  'This request is for a different book': 'Đề nghị phải gắn với đúng cuốn sách trong yêu cầu.',
  'The offered book does not match the requested book': 'Cuốn sách được đề nghị không khớp với yêu cầu.',
  'The offered book is no longer available': 'Cuốn sách này không còn sẵn sàng cho mượn.',
  'This book is not available for lending': 'Cuốn sách này không còn sẵn sàng cho mượn.',
  'Offer cannot be accepted': 'Đề nghị này đã thay đổi hoặc không còn chờ xử lý. Hãy tải lại danh sách.',
  'An active loan prevents this request from being cancelled or closed': 'Không thể hủy hoặc đóng yêu cầu khi khoản mượn vẫn đang diễn ra. Hoàn tất việc trả sách trước nha.',
  'Authentication required': 'Phiên đăng nhập không còn hiệu lực. Đăng nhập lại rồi thử nha.',
  'This request cannot be cancelled': 'Yêu cầu này không thể hủy ở trạng thái hiện tại.',
  'Only a confirmed or fulfilled request can be closed': 'Chỉ có thể đóng yêu cầu đã tìm được sách.',
  'A request with an active loan cannot be reopened': 'Không thể mở lại yêu cầu khi khoản mượn vẫn đang hoạt động.',
  'This request cannot be reopened': 'Yêu cầu này không thể mở lại ở trạng thái hiện tại.',
  'Only the borrower can request an extension': 'Chỉ người mượn mới có thể gửi yêu cầu gia hạn.',
  'Only the lender can respond': 'Chỉ người cho mượn mới có thể phản hồi yêu cầu gia hạn.',
  'Only the borrower can mark return': 'Chỉ người mượn mới có thể đánh dấu đã trả sách.',
  'Loan cannot be marked returned': 'Khoản mượn này không thể chuyển sang trạng thái đã trả.',
  'Only the lender can confirm receipt': 'Chỉ người cho mượn mới có thể xác nhận đã nhận sách.',
  'Return is not awaiting confirmation': 'Khoản mượn chưa ở trạng thái chờ xác nhận trả.',
  'Loan not found': 'Không tìm thấy khoản mượn này.',
  'Extension not found': 'Không tìm thấy yêu cầu gia hạn này.',
  'Extension already resolved': 'Yêu cầu gia hạn này đã được xử lý.',
  'A pending extension already exists': 'Đã có một yêu cầu gia hạn đang chờ phản hồi.',
  'Loan is not active': 'Chỉ có thể thao tác khi khoản mượn còn hoạt động.',
  'Loan is no longer active': 'Khoản mượn đã kết thúc; thao tác không còn hiệu lực.',
  'Requested date must be in the future': 'Ngày trả mới cần sau hôm nay.',
  'Requested date must extend the deadline': 'Ngày trả mới cần sau hạn trả hiện tại.',
  'Extension reason is too long': 'Lý do gia hạn không được dài quá 500 ký tự.',
  'This book already has an active accepted request': 'Sách này đang được kết nối với một thành viên khác.',
  'Another request is already accepted for this book': 'Sách này đang được kết nối với một thành viên khác.',
  'An offered book is required for exchange': 'Chọn một cuốn sách của bạn để đề xuất trao đổi.',
  'Offered book is not available': 'Cuốn sách bạn chọn để trao đổi hiện không còn sẵn sàng.',
  'Only your own available books can be offered': 'Bạn chỉ có thể đề xuất cuốn sách sẵn sàng thuộc tài khoản của mình.',
  'The offered book must be available for exchange': 'Cuốn sách đề xuất phải ở hình thức Trao đổi.',
  'An offered book is only allowed for exchange listings': 'Chỉ bài đăng Trao đổi mới cần chọn sách đối ứng.',
  'The offered book is already committed to another active exchange': 'Cuốn sách bạn chọn đang nằm trong một đề nghị trao đổi khác.',
  'One of the books is no longer available': 'Một trong hai cuốn sách trao đổi không còn sẵn sàng.',
  'A competing exchange already consumed one of these books': 'Một trong hai cuốn sách đã được xác nhận trong giao dịch trao đổi khác.',
  'The counteroffer chain has reached its limit': 'Đã đạt giới hạn 3 lần đề nghị sách thay thế cho giao dịch này.',
  'Counteroffer requires an offered book': 'Chọn một cuốn sách thay thế để gửi đề nghị mới.',
  'Counteroffer book is not your available exchange book': 'Cuốn sách thay thế không hợp lệ hoặc không ở trạng thái Trao đổi.',
  'Counteroffer book must be available for exchange': 'Cuốn sách thay thế phải ở hình thức Trao đổi.',
  'Offer is no longer active': 'Đề nghị trao đổi này không còn hiệu lực.',
  'This exchange cannot be completed': 'Giao dịch trao đổi này chưa thể xác nhận hoàn tất.',
  'Only the receiving user can propose another counteroffer': 'Chỉ người nhận đề nghị ban đầu mới có thể gửi đề nghị thay thế.',
  'Only the original requester can respond to a counteroffer': 'Chỉ người gửi đề nghị ban đầu mới có thể phản hồi đề nghị thay thế.',
  'Only the receiving user can respond': 'Chỉ chủ sách nhận được đề nghị mới có thể phản hồi.',
  'Only the requester can cancel': 'Chỉ người gửi đề nghị mới có thể hủy.',
  'Appointment must be in the future': 'Thời gian hẹn phải ở tương lai.',
  'Meeting location is required': 'Địa điểm gặp cần có ít nhất 3 ký tự.',
  'Meeting location must contain 3 to 300 characters': 'Địa điểm gặp cần có từ 3 đến 300 ký tự.',
  'Appointment notes are too long': 'Ghi chú lịch hẹn tối đa 1000 ký tự.',
  'Invalid appointment end time': 'Thời gian kết thúc không thể trước thời gian bắt đầu.',
  'Exchange not found': 'Không tìm thấy giao dịch trao đổi này.',
  'Only exchange participants can schedule': 'Chỉ hai người tham gia trao đổi mới có thể đặt lịch.',
  'Exchange must be accepted before scheduling': 'Cần đồng ý trao đổi trước khi đặt lịch hẹn.',
  'Only loan participants can schedule': 'Chỉ người mượn và người cho mượn mới có thể đặt lịch trả sách.',
  'An active appointment already exists': 'Giao dịch này đã có một lịch hẹn đang chờ hoặc đã xác nhận.',
  'Appointment not found': 'Không tìm thấy lịch hẹn này.',
  'Only appointment participants can respond': 'Chỉ hai người tham gia lịch hẹn mới có thể thao tác.',
  'Only appointment participants can reschedule': 'Chỉ hai người tham gia lịch hẹn mới có thể đề xuất đổi giờ.',
  'Appointment is no longer awaiting confirmation': 'Lịch hẹn này đã được xử lý trước đó. Hãy tải lại lịch nha.',
  'Appointment is no longer awaiting a response': 'Lịch hẹn này đã được xử lý trước đó. Hãy tải lại lịch nha.',
  'The other participant must confirm the appointment': 'Người tham gia còn lại mới có thể xác nhận lịch hẹn này.',
  'The other participant must respond to the appointment': 'Người tham gia còn lại mới có thể từ chối đề xuất này.',
  'Only a confirmed appointment can be rescheduled': 'Chỉ có thể đề xuất đổi giờ cho lịch hẹn đã được xác nhận.',
  'A reschedule proposal is already awaiting a response': 'Đã có một đề xuất đổi giờ khác đang chờ phản hồi.',
  'The confirmed appointment changed; refresh and try again': 'Lịch hẹn đã xác nhận vừa thay đổi. Hãy tải lại lịch rồi thử lại.',
  'Appointment can no longer be cancelled': 'Lịch hẹn này không còn ở trạng thái có thể hủy.',
  'Exchange is no longer awaiting handover': 'Giao dịch trao đổi không còn ở trạng thái chờ giao sách.',
  'Book is no longer available': 'Sách này hiện không còn khả dụng.',
  'Request not found': 'Không tìm thấy lời đề nghị này.',
  'Invalid login credentials': 'Email hoặc mật khẩu không đúng.',
  'Email not confirmed': 'Hãy xác nhận email trước khi đăng nhập.',
  'Token has expired or is invalid': 'Mã xác nhận đã hết hạn hoặc không chính xác. Hãy gửi mã mới.',
  'Token is invalid or has expired': 'Mã xác nhận đã hết hạn hoặc không chính xác. Hãy gửi mã mới.',
  'Message must contain 10 to 1000 characters': 'Lời nhắn cần dài từ 10 đến 1000 ký tự.',
  'Auth session missing!': 'Phiên đăng nhập không còn hiệu lực. Đăng nhập lại để tiếp tục nha.',
}

type ErrorContext = 'storage' | 'database'

interface ErrorParts {
  name: string
  message: string
  code?: string
  statusCode?: string
  rawStatus?: string | number
}

function extractErrorParts(error: unknown): ErrorParts | null {
  if (typeof error === 'string') {
    const message = error.trim()
    return message ? { name: 'Error', message } : null
  }
  if (!error || typeof error !== 'object') return null
  const record = error as {
    name?: unknown
    message?: unknown
    code?: unknown
    status?: unknown
    statusCode?: unknown
  }
  const message = typeof record.message === 'string' ? record.message.trim() : ''
  const code = typeof record.code === 'string' ? record.code.trim() : undefined
  const rawStatus =
    typeof record.status === 'number' || typeof record.status === 'string'
      ? record.status
      : typeof record.statusCode === 'number' || typeof record.statusCode === 'string'
        ? record.statusCode
        : undefined
  const statusCode = rawStatus !== undefined ? String(rawStatus) : undefined
  const name = typeof record.name === 'string' && record.name.trim()
    ? record.name.trim()
    : error instanceof Error
      ? error.name
      : 'SupabaseError'
  if (!message && !code) return null
  return { name, message, code, statusCode, rawStatus }
}

export function isMissingDatabaseSchemaError(error: unknown): boolean {
  const parts = extractErrorParts(error)
  if (!parts) return false
  return (
    parts.code === 'PGRST202' ||
    parts.code === 'PGRST205' ||
    parts.code === '42P01' ||
    parts.code === '42703' ||
    /schema cache|does not exist|could not find (?:the )?(?:table|function|relationship|column)/i.test(parts.message)
  )
}

export function classifyUserFacingErrorMessage(
  message: string,
  options: { context?: ErrorContext; bucket?: string; statusCode?: string; code?: string } = {},
): string | undefined {
  const normalized = message.trim()
  if (!normalized && !options.code) return undefined
  const { context, statusCode, code } = options

  if (/user already registered|email.{0,30}already registered|already.{0,20}registered/i.test(normalized)) {
    return 'Chưa thể tạo tài khoản. Nếu bạn đã có tài khoản, hãy đăng nhập hoặc dùng tính năng quên mật khẩu nha.'
  }
  if (code === '42501') {
    return 'Bạn không có quyền thực hiện thao tác này.'
  }
  if (code === '23505') {
    return 'Lời đề nghị đã tồn tại hoặc sách vừa được người khác kết nối. Hãy tải lại trang nha.'
  }
  if (code === '23503') {
    return 'Dữ liệu liên quan không tồn tại hoặc đã bị gỡ trước đó. Hãy tải lại trang nha.'
  }
  if (code === '22P02') {
    return 'Định dạng dữ liệu chưa hợp lệ. Hãy kiểm tra lại ngày tháng hoặc giá trị bạn đã nhập nha.'
  }
  if (code === '23502' || code === '23514') {
    return 'Dữ liệu lời đề nghị chưa hợp lệ ở máy chủ. Tin nhắn của bạn vẫn được giữ lại; hãy thử lại sau nha.'
  }
  if (code === 'PGRST202') {
    return 'Tính năng gửi đề nghị đang cần cập nhật cấu hình máy chủ. Tin nhắn của bạn vẫn được giữ lại; hãy thử lại sau nha.'
  }
  if (code === 'PGRST205' || code === '42P01' || code === '42703') {
    return 'Cơ sở dữ liệu chưa được cập nhật đầy đủ bảng hoặc trường cho tính năng này. Vui lòng thử lại sau hoặc báo quản trị viên.'
  }

  if (/unsupported provider|provider.{0,30}(?:not enabled|disabled)|provider_not_enabled/i.test(normalized)) {
    return 'Cách đăng nhập này hiện chưa sẵn sàng. Hãy thử đăng nhập bằng email nha.'
  }
  if (/redirect_uri_mismatch|redirect[ _-]?(?:uri|url).{0,40}(?:mismatch|not allowed|invalid)/i.test(normalized)) {
    return 'Chưa thể hoàn tất đăng nhập lúc này. Hãy thử lại hoặc đăng nhập bằng email nha.'
  }
  if (/rate.?limit|too many requests/i.test(normalized)) {
    return 'Bạn vừa thử quá nhiều lần. Chờ một chút rồi thử lại nha.'
  }
  if (/email not confirmed/i.test(normalized)) {
    return 'Hãy xác nhận email bằng mã gửi đến hộp thư trước khi đăng nhập.'
  }
  if (/token has expired|token is invalid|invalid.*otp|otp.*expired/i.test(normalized)) {
    return 'Mã xác nhận đã hết hạn hoặc không chính xác. Hãy gửi mã mới.'
  }

  if (/failed to fetch|fetch failed|networkerror|network request failed|request timed out|timed out|timeout|temporary connection failure|connection (?:reset|refused|closed)/i.test(normalized)) {
    return 'Kết nối đang không ổn định. Kiểm tra mạng rồi thử lại nha.'
  }
  if (
    statusCode === '401' ||
    /(?:jwt|token).{0,25}(?:expired|invalid)|auth(?:entication)? session (?:missing|expired)|not authenticated|unauthorized/i.test(normalized)
  ) {
    return 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Đăng nhập lại rồi thử nha.'
  }
  if (
    /bucket(?:\s+(?:not found|does not exist)|\s+.*(?:missing|not found))|storage bucket.*(?:missing|not found)|missing.*bucket/i.test(normalized)
  ) {
    return 'Chưa thể tải ảnh lên lúc này. Hãy thử lại sau nha.'
  }
  if (context === 'storage' && (statusCode === '413' || /(?:maximum|exceed|too large).{0,40}(?:size|limit)|(?:size|limit).{0,40}(?:maximum|exceed|too large)/i.test(normalized))) {
    return 'Ảnh sau khi tối ưu vẫn vượt quá giới hạn 5 MB. Hãy chọn ảnh khác nha.'
  }
  if (
    /invalid.*(?:mime|content.?type|payload|image|file)|unsupported.*(?:mime|image|file)|(?:mime|content.?type).{0,40}(?:invalid|unsupported|not allowed|not supported)|format.*(?:image|file) not supported/i.test(normalized)
  ) {
    return 'Ảnh tải lên không hợp lệ. Hãy dùng tệp ảnh PNG, JPG hoặc WebP nha.'
  }
  if (
    context === 'storage' &&
    (statusCode === '403' || /permission denied|not allowed to upload|row-level security|rls policy|storage policy|policy.*storage/i.test(normalized))
  ) {
    return 'Chưa thể tải ảnh lên lúc này. Hãy thử lại sau nha.'
  }
  if (context === 'storage') {
    return 'Không thể tải ảnh lên. Hãy thử lại sau nha.'
  }
  if (
    /schema cache|could not find (?:the )?(?:table|relationship|column)|relation .+ does not exist|column .+ does not exist/i.test(normalized)
  ) {
    return 'Cơ sở dữ liệu chưa được cập nhật đầy đủ cho tính năng này. Vui lòng thử lại sau hoặc báo quản trị viên.'
  }
  if (
    context === 'database' ||
    /violates .+ constraint|duplicate key|invalid input syntax|^(?:pgrst|postgrest|22p02|235\d{2})\b/i.test(normalized)
  ) {
    return 'Chưa thể lưu nội dung. Hãy thử lại sau nha.'
  }
  return undefined
}

export function userFacingError(error: unknown, fallback: string): string {
  const parts = extractErrorParts(error)
  if (!parts) return fallback
  const { message, code, statusCode } = parts
  if (message && KNOWN_DOMAIN_ERRORS[message]) return KNOWN_DOMAIN_ERRORS[message]
  if (message && SAFE_VIETNAMESE_MESSAGES.some((safe) => message.startsWith(safe))) return message
  const classified = classifyUserFacingErrorMessage(message, { code, statusCode })
  if (classified) return classified
  if (message && TECHNICAL_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return fallback
  }
  return message || fallback
}

export function safeErrorMetadata(error: unknown): {
  name?: string
  code?: string
  status?: string | number
} {
  const parts = extractErrorParts(error)
  if (!parts) return { name: 'UnknownError' }
  return {
    name: parts.name,
    ...(parts.code ? { code: parts.code } : {}),
    ...(parts.rawStatus !== undefined ? { status: parts.rawStatus } : {}),
  }
}

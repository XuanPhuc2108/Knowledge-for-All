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
  'An active offer already exists': 'Bạn đã gửi đề nghị cho cuốn sách này. Hãy tải lại danh sách để xem trạng thái mới nhất.',
  'Offer start date cannot be in the past': 'Ngày bắt đầu cho mượn không thể ở quá khứ.',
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
  'Loan is not active': 'Chỉ có thể gia hạn khi khoản mượn còn hoạt động.',
  'Loan is no longer active': 'Khoản mượn đã kết thúc; yêu cầu gia hạn không còn hiệu lực.',
  'Requested date must be in the future': 'Ngày trả mới cần sau hôm nay.',
  'Requested date must extend the deadline': 'Ngày trả mới cần sau hạn trả hiện tại.',
  'Extension reason is too long': 'Lý do gia hạn không được dài quá 500 ký tự.',
  'This book already has an active accepted request': 'Sách này đang được kết nối với một thành viên khác.',
  'Another request is already accepted for this book': 'Sách này đang được kết nối với một thành viên khác.',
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

export function classifyUserFacingErrorMessage(
  message: string,
  options: { context?: ErrorContext; bucket?: string; statusCode?: string; code?: string } = {},
): string | undefined {
  const normalized = message.trim()
  if (!normalized) return undefined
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
  if (code === '23502' || code === '23514') {
    return 'Dữ liệu lời đề nghị chưa hợp lệ ở máy chủ. Tin nhắn của bạn vẫn được giữ lại; hãy thử lại sau nha.'
  }
  if (code === 'PGRST202') {
    return 'Tính năng gửi đề nghị đang cần cập nhật cấu hình máy chủ. Tin nhắn của bạn vẫn được giữ lại; hãy thử lại sau nha.'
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
    context === 'database' ||
    /schema cache|could not find (?:the )?(?:table|relationship|column)|relation .+ does not exist|column .+ does not exist|violates .+ constraint|duplicate key|invalid input syntax|^(?:pgrst|postgrest|22p02|235\d{2})\b/i.test(normalized)
  ) {
    return 'Chưa thể lưu nội dung. Hãy thử lại sau nha.'
  }
  return undefined
}

export function userFacingError(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message.trim()) return fallback
  const message = error.message.trim()
  const structuredError = error as Error & { code?: unknown; status?: unknown }
  const code = typeof structuredError.code === 'string' ? structuredError.code : undefined
  const statusCode = typeof structuredError.status === 'number' || typeof structuredError.status === 'string'
    ? String(structuredError.status)
    : undefined
  if (KNOWN_DOMAIN_ERRORS[message]) return KNOWN_DOMAIN_ERRORS[message]
  if (SAFE_VIETNAMESE_MESSAGES.some((safe) => message.startsWith(safe))) return message
  const classified = classifyUserFacingErrorMessage(message, { code, statusCode })
  if (classified) return classified
  if (TECHNICAL_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return fallback
  }
  return message
}

export function safeErrorMetadata(error: unknown): {
  name?: string
  code?: string
  status?: string | number
} {
  if (!(error instanceof Error)) return { name: 'UnknownError' }
  const structuredError = error as Error & { code?: unknown; status?: unknown }
  return {
    name: error.name,
    ...(typeof structuredError.code === 'string' ? { code: structuredError.code } : {}),
    ...(typeof structuredError.status === 'string' || typeof structuredError.status === 'number'
      ? { status: structuredError.status }
      : {}),
  }
}

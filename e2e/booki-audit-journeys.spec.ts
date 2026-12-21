import { expect, test, type Page } from '@playwright/test'

const USER_A = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  fullName: 'Minh Thư',
  email: 'minhthu@booki.test',
  showContactPhone: false,
  showContactEmail: false,
  showArea: false,
  locationEnabled: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const USER_B = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  fullName: 'Hoàng Nam',
  email: 'hoangnam@booki.test',
  showContactPhone: false,
  showContactEmail: false,
  showArea: false,
  locationEnabled: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

const BORROW_BOOK = {
  id: 'book-borrow-1',
  ownerId: USER_B.id,
  ownerName: USER_B.fullName,
  title: 'Tuổi Trẻ Đáng Giá Bao Nhiêu',
  author: 'Rosie Nguyễn',
  category: 'Kỹ năng sống',
  condition: 'good',
  exchangeType: 'borrow',
  description: 'Sách giữ gìn cẩn thận.',
  imageUrls: [],
  status: 'available',
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
}

const EXCHANGE_BOOK_B = {
  id: 'book-exchange-b',
  ownerId: USER_B.id,
  ownerName: USER_B.fullName,
  title: 'Cây Cam Ngọt Của Tôi',
  author: 'José Mauro de Vasconcelos',
  category: 'Văn học',
  condition: 'good',
  exchangeType: 'exchange',
  description: 'Đổi sách văn học.',
  imageUrls: [],
  status: 'available',
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
}

const EXCHANGE_BOOK_A = {
  id: 'book-exchange-a',
  ownerId: USER_A.id,
  ownerName: USER_A.fullName,
  title: 'Hoàng Tử Bé',
  author: 'Antoine de Saint-Exupéry',
  category: 'Văn học',
  condition: 'new',
  exchangeType: 'exchange',
  description: 'Sách mới đọc 1 lần.',
  imageUrls: [],
  status: 'available',
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
}

async function seedUsersAndBooks(page: Page) {
  await page.goto('/')
  await page.evaluate(({ userA, userB, books }) => {
    localStorage.clear()
    localStorage.setItem('sgn_users', JSON.stringify([userA, userB]))
    localStorage.setItem('sgn_books', JSON.stringify(books))
    localStorage.setItem('sgn_session', userA.id)
  }, { userA: USER_A, userB: USER_B, books: [BORROW_BOOK, EXCHANGE_BOOK_B, EXCHANGE_BOOK_A] })
}

async function switchAccount(page: Page, userId: string) {
  await page.evaluate((id) => {
    localStorage.setItem('sgn_session', id)
  }, userId)
  await page.reload()
}

test('Journeys A, B, C, D & E: two-account borrowing, extension, return, schedule, and book detail proposal', async ({ page }) => {
  test.setTimeout(60_000)
  // 1. Account A opens Book Detail of Account B's borrowable book and tests validation + submission
  await seedUsersAndBooks(page)
  await page.goto(`/app/books/${BORROW_BOOK.id}`)
  await expect(page.getByRole('heading', { name: BORROW_BOOK.title })).toBeVisible()

  await page.getByRole('button', { name: 'Gửi lời đề nghị' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gửi lời đề nghị' })
  await expect(dialog).toBeVisible()

  // Submit short message -> validation error keeps message intact
  const messageBox = dialog.getByLabel(/Lời nhắn/)
  await messageBox.fill('Ngắn')
  await dialog.getByRole('button', { name: 'Gửi đề nghị' }).click()
  await expect(dialog.getByRole('alert')).toContainText('10 đến 1000 ký tự')
  await expect(messageBox).toHaveValue('Ngắn')

  // Valid message -> creates borrowing request and navigates to /app/borrowing
  await messageBox.fill('Chào bạn, mình muốn mượn cuốn sách này để đọc trong 2 tuần ạ.')
  await dialog.getByRole('button', { name: 'Gửi đề nghị' }).click()
  await expect(page).toHaveURL(/\/app\/borrowing$/)

  // 2. Account A creates a standalone borrowing request (testing required & date validation first)
  await page.getByRole('button', { name: 'Đăng yêu cầu', exact: true }).click()
  await page.locator('form').getByRole('button', { name: 'Đăng yêu cầu', exact: true }).click()
  await expect(page.getByText('Nhập tên sách tối thiểu 2 ký tự')).toBeVisible()

  await page.getByLabel(/Tên sách/).fill('Nhà Giả Kim')
  await page.getByLabel('Ngày muốn bắt đầu').fill('2099-02-10')
  await page.getByLabel('Số ngày dự kiến').fill('7')
  // Expected return auto-filled to 2099-02-17; submit should succeed
  await expect(page.getByLabel('Ngày dự kiến trả')).toHaveValue('2099-02-17')
  await page.locator('form').getByRole('button', { name: 'Đăng yêu cầu', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Nhà Giả Kim' })).toBeVisible()

  // 3. Switch to Account B: checks notification & makes lending offer for BORROW_BOOK
  await page.goto('/app/borrowing')
  await switchAccount(page, USER_B.id)
  await expect(page.getByText('Có người muốn mượn sách của bạn')).toBeVisible()
  await page.getByRole('button', { name: 'Tôi có thể cho mượn' }).first().click()
  await page.getByLabel(/Bắt đầu cho mượn/).fill('2099-02-01')
  await page.getByLabel(/Ngày dự kiến nhận lại/).fill('2099-02-15')
  await page.getByRole('button', { name: 'Gửi đề nghị', exact: true }).click()
  await expect(page.getByText('Đề nghị của bạn: Đang chờ')).toBeVisible()

  // 4. Switch to Account A: accepts offer -> creates active loan
  await switchAccount(page, USER_A.id)
  await page.getByRole('button', { name: 'Chấp nhận' }).first().click()
  await expect(page.getByRole('heading', { name: 'Sách đang theo dõi' })).toBeVisible()
  await expect(page.getByText('Bạn đang mượn')).toBeVisible()

  // 5. Journey B: Account A requests extension -> Account B approves -> due date updates
  await page.getByRole('button', { name: 'Xin gia hạn' }).click()
  await page.getByLabel(/Ngày trả mới/).fill('2099-02-22')
  await page.getByLabel(/Lý do/).fill('Mình cần thêm 1 tuần để đọc kỹ.')
  await page.getByRole('button', { name: 'Gửi gia hạn' }).click()
  await expect(page.getByText('Đang chờ phản hồi gia hạn')).toBeVisible()

  await switchAccount(page, USER_B.id)
  await page.getByRole('button', { name: 'Quản lý mượn/trả' }).click()
  await page.getByRole('button', { name: 'Chấp nhận' }).click()
  await expect(page.getByText(/22 thg 2, 2099/)).toBeVisible()

  // 6. Journey E & C: Account A proposes return appointment on /app/schedule -> Account B confirms
  await switchAccount(page, USER_A.id)
  await page.goto('/app/schedule')
  await expect(page.getByRole('heading', { name: 'Lịch của tôi' })).toBeVisible()
  await page.getByRole('button', { name: 'Đề xuất lịch hẹn' }).click()
  await page.getByLabel(/Loại lịch/).selectOption('return')
  await page.locator('select[name="targetId"] option').nth(1).textContent()
  const targetVal = await page.locator('select[name="targetId"] option').nth(1).getAttribute('value')
  await page.locator('select[name="targetId"]').selectOption(targetVal!)
  await page.locator('input[name="date"]').fill('2099-02-22')
  await page.locator('input[name="time"]').fill('10:30')
  await page.locator('input[name="location"]').fill('Cổng thư viện trung tâm')
  await page.getByRole('button', { name: 'Gửi đề xuất' }).click()
  await expect(page.getByText('Cổng thư viện trung tâm').first()).toBeVisible()

  await switchAccount(page, USER_B.id)
  await page.getByRole('button', { name: 'Xác nhận' }).first().click()
  await expect(page.getByText('Đã xác nhận').first()).toBeVisible()

  // 7. Complete return: Account A marks returned -> Account B confirms receipt -> completed history
  await switchAccount(page, USER_A.id)
  await page.goto('/app/borrowing')
  await page.getByRole('button', { name: 'Quản lý mượn/trả' }).click()
  await page.getByRole('button', { name: 'Tôi đã trả sách' }).click()

  await switchAccount(page, USER_B.id)
  await page.getByRole('button', { name: 'Quản lý mượn/trả' }).click()
  await page.getByRole('button', { name: 'Xác nhận đã nhận lại', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Giao dịch đã hoàn tất' })).toBeVisible()
  await expect(page.getByText(/Bạn đã cho mượn · Hoàn tất ngày/)).toBeVisible()
})

test('Mobile viewport: BookDetail send-offer dialog scrolls safely and keeps submit button reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 667 })
  await seedUsersAndBooks(page)
  await page.goto(`/app/books/${EXCHANGE_BOOK_B.id}`)
  await page.getByRole('button', { name: 'Đề xuất trao đổi' }).click()

  const dialog = page.getByRole('dialog', { name: 'Gửi lời đề nghị' })
  await expect(dialog).toBeVisible()
  const submitBtn = dialog.getByRole('button', { name: 'Gửi đề nghị' })
  await expect(submitBtn).toBeVisible()
  const box = await submitBtn.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y + box!.height).toBeLessThanOrEqual(667)
  // Verify no horizontal overflow on mobile
  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(hasHorizontalOverflow).toBe(false)
})

test('Exchange workflow: send offer, accept, schedule handover, and confirm two-sided completion', async ({ page }) => {
  await seedUsersAndBooks(page)
  await page.goto(`/app/books/${EXCHANGE_BOOK_B.id}`)
  await page.getByRole('button', { name: 'Đề xuất trao đổi' }).click()
  const dialog = page.getByRole('dialog', { name: 'Gửi lời đề nghị' })
  await dialog.locator('#offered-book').selectOption(EXCHANGE_BOOK_A.id)
  await dialog.getByLabel(/Lời nhắn/).fill('Mình muốn đổi cuốn Hoàng Tử Bé lấy cuốn Cây Cam Ngọt Của Tôi nhé.')
  await dialog.getByRole('button', { name: 'Gửi đề nghị' }).click()
  await expect(page).toHaveURL(/\/app\/requests$/)
  await expect(page.getByText('Đang chờ phản hồi')).toBeVisible()

  // Account B accepts exchange request
  await switchAccount(page, USER_B.id)
  await page.getByRole('button', { name: 'Đồng ý' }).click()
  await expect(page.getByText('Chờ đặt lịch')).toBeVisible()

  // Account B navigates to schedule via button and proposes exchange appointment
  await page.getByRole('link', { name: 'Đặt lịch trao đổi' }).click()
  await expect(page).toHaveURL(/\/app\/schedule\?kind=exchange/)
  await page.locator('input[name="date"]').fill('2099-03-05')
  await page.locator('input[name="time"]').fill('15:00')
  await page.locator('input[name="location"]').fill('Quán cà phê Sách Quận 1')
  await page.getByRole('button', { name: 'Gửi đề xuất' }).click()
  await expect(page.getByText('Quán cà phê Sách Quận 1').first()).toBeVisible()

  // Account A confirms exchange appointment and marks completion
  await switchAccount(page, USER_A.id)
  await page.getByRole('button', { name: 'Xác nhận' }).first().click()
  await expect(page.getByText('Đã xác nhận').first()).toBeVisible()

  await page.goto('/app/requests')
  await page.getByRole('button', { name: 'Xác nhận đã hoàn tất' }).click()
  await expect(page.getByText(/Chờ người còn lại xác nhận/)).toBeVisible()

  // Account B confirms completion -> exchange completed & books updated to exchanged
  await switchAccount(page, USER_B.id)
  await page.getByRole('button', { name: 'Xác nhận đã hoàn tất' }).click()
  await expect(page.getByText('Đã hoàn tất').first()).toBeVisible()
})

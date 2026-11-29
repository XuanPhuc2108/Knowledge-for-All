import { test, expect } from '@playwright/test'

test.skip(
  process.env.VITE_BOOKI_LOCAL_PREVIEW !== 'true',
  'Bài kiểm tra chỉ chạy với Local Preview.',
)

test('sidebar stays visible and schedule route opens', async ({ page }) => {
  await page.goto('/app')
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.waitForTimeout(150)

  const sidebar = page.locator('.app-sidebar')
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    await expect(sidebar).toBeVisible()
    await expect(sidebar).toHaveCSS('position', 'sticky')
  }

  await page.goto('/app/schedule')
  await expect(page.getByRole('heading', { name: 'Lịch của tôi', level: 1 })).toBeVisible()
  await expect(page.getByText('MY SCHEDULE')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Đề xuất lịch hẹn' })).toBeVisible()
})

test('catalog search finds a far-page book and dropdown closes with Escape', async ({ page }) => {
  await page.addInitScript(() => {
    const now = new Date().toISOString()
    const books = Array.from({ length: 50 }, (_, index) => ({
      id: `catalog-${index}`,
      ownerId: 'ambient-test-owner',
      ownerName: 'Local Preview',
      title: index === 47 ? 'Nhà giả kim' : `Sách kiểm thử ${index}`,
      author: index === 47 ? 'Paulo Coelho' : 'Tác giả kiểm thử',
      category: 'Văn học',
      condition: 'good',
      exchangeType: 'share',
      description: index === 47 ? 'Bản dịch truyện tìm kiếm toàn catalog' : 'Dữ liệu kiểm thử',
      imageUrls: [],
      status: 'available',
      createdAt: new Date(Date.now() - index * 60_000).toISOString(),
      updatedAt: now,
    }))
    localStorage.setItem('sgn_books', JSON.stringify(books))
  })

  await page.goto('/app')
  const search = page.getByRole('searchbox', { name: 'Tìm theo tên sách, tác giả, thể loại hoặc mô tả' })
  await search.fill('Nha gia kim')
  await expect(page.getByText('Nhà giả kim', { exact: true }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Lọc theo thể loại' }).click()
  const categoryMenu = page.getByRole('listbox', { name: 'Thể loại sách' })
  await expect(categoryMenu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(categoryMenu).toHaveCount(0)

  await page.getByRole('button', { name: 'Lọc theo thể loại' }).click()
  await page.getByRole('option', { name: 'Văn học' }).click()
  await expect(page.getByRole('button', { name: 'Lọc theo thể loại' })).toContainText('Văn học')
  await expect(categoryMenu).toHaveCount(0)

  await page.getByRole('button', { name: 'Lọc theo thể loại' }).click()
  await page.getByRole('heading', { name: 'Bạn cần tìm sách gì?' }).click()
  await expect(categoryMenu).toHaveCount(0)
})

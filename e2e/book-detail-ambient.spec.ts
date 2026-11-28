import { test, expect } from '@playwright/test'

test.skip(
  process.env.VITE_BOOKI_LOCAL_PREVIEW !== 'true',
  'Bài kiểm tra này chỉ chạy khi Local Preview được bật tường minh.',
)

const covers = [
  { id: 'turquoise', color: '#149ba3', tone: 'balanced' },
  { id: 'blue', color: '#1874c9', tone: 'balanced' },
  { id: 'red-orange', color: '#d94f25', tone: 'balanced' },
  { id: 'dark', color: '#151820', tone: 'dark' },
  { id: 'cream', color: '#faf6ea', tone: 'bright' },
  { id: 'monochrome', color: '#777777', tone: 'balanced' },
] as const

test('book-cover ambient adapts to dark, bright, and colorful covers', async ({ page }) => {
  const books = covers.map(({ id }) => ({
    id: `ambient-${id}`,
    ownerId: 'ambient-test-owner',
    ownerName: 'Local Preview',
    title: `Bìa kiểm thử mô phỏng ${id}`,
    category: 'Văn học',
    condition: 'good',
    exchangeType: 'share',
    description: 'Dữ liệu giả lập chỉ để kiểm tra ánh sáng cục bộ.',
    imageUrls: [`/ambient-test/${id}.svg`],
    status: 'available',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }))

  await page.route('**/ambient-test/*.svg', async (route) => {
    const coverId = new URL(route.request().url()).pathname.split('/').pop()?.replace('.svg', '')
    const cover = covers.find(({ id }) => id === coverId)
    if (!cover) {
      await route.fulfill({ status: 404 })
      return
    }
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="320"><rect width="240" height="320" fill="${cover.color}"/></svg>`,
    })
  })

  await page.addInitScript((seedBooks) => {
    localStorage.setItem('sgn_books', JSON.stringify(seedBooks))
  }, books)

  for (const { id, tone } of covers) {
    await page.goto(`/books/ambient-${id}`)
    await expect(page.locator('.book-detail-ambient')).toHaveAttribute('data-cover-tone', tone)
    await expect(page.locator('.book-cover-tilt img')).toBeVisible()
    await expect(page.locator('.book-detail-ambient img')).toHaveCSS('filter', /blur/)
    await expect(page.locator('.book-cover-tilt-target')).toHaveCSS('filter', 'none')
  }
})

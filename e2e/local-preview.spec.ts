import { test, expect } from '@playwright/test'

test.skip(
  process.env.VITE_BOOKI_LOCAL_PREVIEW !== 'true',
  'Bài kiểm tra này chỉ chạy khi Local Preview được bật tường minh.',
)

test('local preview opens protected routes as a clearly identified member', async ({ page }) => {
  const supabaseRequests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).hostname.includes('supabase')) supabaseRequests.push(request.url())
  })
  await page.addInitScript(() => {
    localStorage.setItem('booki_local_qa_admin_v1', 'true')
  })

  await page.goto('/app/borrowing')
  await expect(page.locator('.local-preview-badge')).toBeVisible()
  await expect(page).toHaveURL(/\/app\/borrowing$/)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('.local-preview-badge')).toContainText('BẢN THỬ NGHIỆM')
  await page.reload()
  await expect(page).toHaveURL(/\/app\/borrowing$/)
  await expect(page.locator('.local-preview-badge')).toBeVisible()

  await page.goto('/app/settings#account')
  await expect(page.locator('#account').getByText('Bạn đọc Booki')).toBeVisible()
  await expect(page.getByText('preview@example.test')).toBeVisible()
  await expect(page.locator('#account').getByText('Trên thiết bị này', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Lưu hồ sơ' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Đổi mật khẩu' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Xóa tài khoản' })).toHaveCount(0)

  await page.goto('/app/settings#theme')
  await page.locator('label.theme-option').filter({ hasText: 'Dịu mắt khi thiếu sáng' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await page.goto('/app/moderation')
  await expect(page.getByText('Tài khoản hiện tại không có quyền truy cập.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Mở Booki Guard cho QA local' })).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Thống kê nền tảng' })).toHaveCount(0)

  await page.goto('/app')
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await page.getByRole('button', { name: 'Mở menu điều hướng' }).click()
  }
  await page.getByRole('button', { name: 'Thoát xem trước' }).click()
  await expect(page).toHaveURL(/\/(?:login)?$/)
  await expect(page.locator('.local-preview-badge')).toHaveCount(0)
  await page.evaluate(() => {
    window.history.pushState({}, '', '/app/borrowing')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(page).toHaveURL(/\/login$/)
  expect(supabaseRequests).toEqual([])
})

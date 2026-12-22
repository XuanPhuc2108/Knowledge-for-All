# Mượn sách, lịch hẹn và nhắc hạn trong Supabase

Các migration dưới đây chỉ được áp dụng trên môi trường Supabase staging/dev sau khi
đã sao lưu và kiểm tra; không chạy trực tiếp trên production từ môi trường phát triển.

## Thứ tự migration

1. `supabase-migration-book-borrowing.sql`
2. `supabase-migration-book-borrowing-completion.sql`
3. `supabase-migration-book-exchange-scheduling.sql`
4. `supabase-migration-book-cover-storage.sql` (cần cho ảnh bìa yêu cầu mượn)
5. `supabase-migration-booki-borrowing-book-links.sql`
6. `supabase-migration-booki-schedule-history.sql`
7. `supabase-migration-booki-detail-borrowing-workflow.sql`
8. `supabase-migration-booki-audit-repairs.sql`
9. `supabase-migration-booki-product-completion.sql` (nếu project chưa có các RPC hoàn thiện trao đổi)

Migration thứ tư liên kết đề nghị và phiếu mượn với cuốn sách cụ thể; nó thay RPC
chấp nhận đề nghị để khóa yêu cầu/sách, tạo phiếu mượn, đóng các đề nghị cạnh tranh,
cập nhật trạng thái sách và gửi thông báo trong cùng transaction.
Migration thứ năm ghi lịch sử cuộc hẹn, hỗ trợ đề xuất đổi lịch hai bên và thêm bảng
chống gửi lặp nhắc lịch. Không migration nào được chạy tự động bởi ứng dụng.

## Nhắc hạn vay

Migration `supabase-migration-book-borrowing-completion.sql` cung cấp
`public.process_borrowing_reminders()` cùng bảng `public.borrowing_reminder_deliveries`.

Hàm này gửi nhắc cho người mượn đối với loan đang `active`:

- Còn 3 ngày, còn 1 ngày, đến hạn và quá hạn.
- Mỗi mốc/ngày hạn chỉ gửi một lần; hạn mới sau gia hạn tạo khóa nhắc mới.

## Nhắc cuộc hẹn

`public.process_book_appointment_reminders()` (migration thứ năm) gửi nhắc một ngày
và một giờ trước cuộc hẹn đã xác nhận. Hàm chỉ quét các cửa sổ 5 phút và có unique
key theo cuộc hẹn/người nhận/mốc nhắc, vì vậy scheduler cần chạy mỗi 5 phút.

## Bật scheduler trên staging/dev

Sau khi áp dụng các migration cần thiết, mở Supabase Dashboard → **SQL Editor** và
chạy SQL sau. Lịch dùng UTC; 17:00 UTC tương ứng 00:00 hôm sau tại Việt Nam.

```sql
create extension if not exists pg_cron;

select cron.schedule(
  'booki-borrowing-reminders-daily',
  '0 17 * * *',
  $$select public.process_borrowing_reminders();$$
);

select cron.schedule(
  'booki-appointment-reminders-every-5-minutes',
  '*/5 * * * *',
  $$select public.process_book_appointment_reminders();$$
);
```

Nếu `pg_cron` chưa được cung cấp/bật cho project, scheduler chưa hoạt động. Khi đó
cần bật extension theo cấu hình của Supabase project hoặc cấu hình Supabase Edge
Function có lịch gọi các RPC định kỳ. Không thể kết luận reminder đã được gửi chỉ
từ việc migration hoặc giao diện đã cài đặt.

Kiểm tra job và lần chạy:

```sql
select * from cron.job;
select * from cron.job_run_details
order by start_time desc
limit 20;
```

Hai hàm reminder chỉ cấp quyền thực thi cho `service_role`; không đưa service-role
key vào frontend. Không chạy câu lệnh này trên production nếu chưa được chủ dự án
phê duyệt.

Có thể kiểm tra thủ công trên dữ liệu staging bằng:

```sql
select public.process_borrowing_reminders();
select public.process_book_appointment_reminders();
```

Kết quả `0` thường có nghĩa là hiện không có khoản vay/cuộc hẹn nằm trong cửa sổ nhắc.

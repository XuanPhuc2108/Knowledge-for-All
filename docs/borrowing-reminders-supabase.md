# Bật tính năng mượn sách, lịch hẹn và lời nhắn trong Supabase

Ba màn hình `/app/borrowing`, `/app/schedule` và `/app/requests` đọc trực tiếp
bảng, view và RPC trong Supabase. Deploy lại frontend trên Vercel không cập nhật
database; nếu thiếu một đối tượng hoặc cột, màn hình sẽ báo database chưa được
cập nhật.

## Trước khi chạy migration

- Đảm bảo project đã cài schema nền từ `supabase-schema.sql`. Không chạy lại file
  này trên database đã hoạt động: file tạo policy không idempotent.
- Sao lưu database và áp dụng toàn bộ chuỗi dưới đây trên staging trước. Chỉ áp
  dụng production theo quy trình phát hành của project sau khi đã xác nhận backup.
- Chạy từng file theo thứ tự, giữ nguyên mỗi file trong một lần chạy để transaction
  của migration được hoàn tất. Không đưa `service_role` key vào frontend.

## Thứ tự migration

1. `supabase-migration-profile-settings-marketplace.sql`
2. `supabase-migration-book-contact-social.sql`
3. `supabase-migration-booki-roles-moderation.sql`
4. `supabase-migration-book-borrowing.sql`
5. `supabase-migration-book-borrowing-completion.sql`
6. `supabase-migration-book-exchange-scheduling.sql`
7. `supabase-migration-book-cover-storage.sql`
8. `supabase-migration-booki-borrowing-book-links.sql`
9. `supabase-migration-booki-schedule-history.sql`
10. `supabase-migration-booki-detail-borrowing-workflow.sql`
11. `supabase-migration-booki-product-completion.sql`
12. `supabase-migration-booki-guard.sql`
13. `supabase-migration-booki-public-profile-join.sql`
14. `supabase-migration-booki-public-books-moderation-visibility.sql`
15. `supabase-migration-booki-audit-repairs.sql`

Các migration 4–11 tạo quy trình yêu cầu mượn, đề nghị gắn với sách, khoản mượn,
lời nhắn trao đổi và lịch hẹn. Migration 12–14 cung cấp các hàm/view mà giao diện
dùng để hiển thị sách và hồ sơ an toàn; migration 15 cập nhật các RPC cuối cùng
cho trạng thái hoàn tất và lịch. Không bỏ qua migration ở giữa chỉ vì một bảng
đã tồn tại.

## Kiểm tra schema sau khi cài

Chạy truy vấn sau trong Supabase SQL Editor. Mọi dòng phải có `installed = true`;
nếu không, áp dụng hoặc sửa migration tương ứng trước khi thử lại giao diện.

```sql
with checks(feature, object_name, installed) as (
  values
    ('Mượn sách', 'borrowing_requests', to_regclass('public.borrowing_requests') is not null),
    ('Mượn sách', 'borrowing_offers', to_regclass('public.borrowing_offers') is not null),
    ('Mượn sách', 'book_loans', to_regclass('public.book_loans') is not null),
    ('Mượn sách', 'loan_extensions', to_regclass('public.loan_extensions') is not null),
    ('Mượn sách', 'in_app_notifications', to_regclass('public.in_app_notifications') is not null),
    ('Lịch hẹn', 'book_appointments', to_regclass('public.book_appointments') is not null),
    ('Lịch hẹn', 'book_appointment_events', to_regclass('public.book_appointment_events') is not null),
    ('Lời nhắn', 'exchange_requests', to_regclass('public.exchange_requests') is not null),
    ('Lời nhắn', 'chats', to_regclass('public.chats') is not null),
    ('Lời nhắn', 'messages', to_regclass('public.messages') is not null),
    ('Dữ liệu giao diện', 'public_books', to_regclass('public.public_books') is not null),
    ('Dữ liệu giao diện', 'public_profiles', to_regclass('public.public_profiles') is not null),
    ('Cột mượn sách', 'borrowing_requests.target_book_id', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'borrowing_requests' and column_name = 'target_book_id'
    )),
    ('Cột mượn sách', 'borrowing_offers.book_id', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'borrowing_offers' and column_name = 'book_id'
    )),
    ('Cột mượn sách', 'book_loans.book_id', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'book_loans' and column_name = 'book_id'
    )),
    ('Cột lịch hẹn', 'book_appointments.reschedule_of', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'book_appointments' and column_name = 'reschedule_of'
    )),
    ('Cột lời nhắn', 'exchange_requests.schedule_status', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'exchange_requests' and column_name = 'schedule_status'
    )),
    ('Cột lời nhắn', 'exchange_requests.completed_at', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'exchange_requests' and column_name = 'completed_at'
    )),
    ('Cột view sách', 'books.contact_zalo_url', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'books' and column_name = 'contact_zalo_url'
    )),
    ('Cột view sách', 'books.contact_messenger_url', exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'books' and column_name = 'contact_messenger_url'
    )),
    ('RPC mượn sách', 'create_book_borrowing_request', to_regprocedure('public.create_book_borrowing_request(uuid,text)') is not null),
    ('RPC mượn sách', 'create_borrowing_offer_for_book', to_regprocedure('public.create_borrowing_offer_for_book(uuid,uuid,text,date,date)') is not null),
    ('RPC lịch hẹn', 'create_book_appointment', to_regprocedure('public.create_book_appointment(text,uuid,uuid,timestamptz,timestamptz,text,text)') is not null),
    ('RPC lời nhắn', 'create_book_exchange_request', to_regprocedure('public.create_book_exchange_request(uuid,text,uuid)') is not null)
)
select feature, object_name, installed
from checks
order by feature, object_name;
```

Các migration có thay đổi schema API đã gửi `NOTIFY pgrst, 'reload schema'`. Nếu đã
cài đủ migration nhưng giao diện vẫn báo thiếu schema, tải lại trang sau khi
PostgREST làm mới schema cache; nếu lỗi còn tiếp diễn, kiểm tra log request trong
Supabase và đối chiếu mã lỗi với đối tượng thiếu.

## Nhắc hạn vay

Migration `supabase-migration-book-borrowing-completion.sql` cung cấp
`public.process_borrowing_reminders()` cùng bảng
`public.borrowing_reminder_deliveries`. Hàm gửi nhắc cho loan đang `active`:

- Còn 3 ngày, còn 1 ngày, đến hạn và quá hạn.
- Mỗi mốc/ngày hạn chỉ gửi một lần; hạn mới sau gia hạn tạo khóa nhắc mới.

## Nhắc cuộc hẹn

`public.process_book_appointment_reminders()` (migration
`supabase-migration-booki-schedule-history.sql`) gửi nhắc một ngày và một giờ
trước cuộc hẹn đã xác nhận. Hàm chỉ quét các cửa sổ 5 phút và có unique key theo
cuộc hẹn/người nhận/mốc nhắc, vì vậy scheduler cần chạy mỗi 5 phút.

Sau khi đã cài schema trên staging, mở Supabase Dashboard → **SQL Editor** và
chạy SQL sau để bật scheduler. Lịch dùng UTC; 17:00 UTC tương ứng 00:00 hôm sau
tại Việt Nam.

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

Nếu `pg_cron` chưa được cung cấp/bật cho project, scheduler chưa hoạt động. Khi
đó cần bật extension theo cấu hình của Supabase project hoặc cấu hình Supabase
Edge Function có lịch gọi các RPC định kỳ. Không thể kết luận reminder đã được
gửi chỉ từ việc migration hoặc giao diện đã cài đặt.

Kiểm tra job và lần chạy:

```sql
select * from cron.job;
select * from cron.job_run_details
order by start_time desc
limit 20;
```

Hai hàm reminder chỉ cấp quyền thực thi cho `service_role`; không chạy chúng từ
frontend. Có thể kiểm tra thủ công trên staging bằng:

```sql
select public.process_borrowing_reminders();
select public.process_book_appointment_reminders();
```

Kết quả `0` thường có nghĩa là hiện không có khoản vay/cuộc hẹn nằm trong cửa sổ
nhắc.

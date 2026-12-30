# S11 Bài 09 — Dọn máy chủ mà không đổi hành vi (`server/bookings.js`)

## 1. Các hành vi API mà bộ test gốc (`tests/booking-basics.test.js`) chưa canh

Bộ test gốc chỉ có **9 test** (chủ yếu kiểm tra mã HTTP của đặt đơn, trùng giờ đơn, liền kề, trùng 1 tuần chưa `skipConflicts`, lặp 3 tuần không trùng, hủy đơn tương lai/404/quá khứ) và helper `listBookings()` luôn gọi `GET /api/bookings` không kèm tham số lọc. Các hành vi quan trọng đang có trong `server/index.js` nhưng **chưa được canh** gồm:

| Đường API | Hành vi hiện có trong `server/index.js` chưa được bộ test gốc canh | Rủi ro trực tiếp trên giao diện React (`src/`) khi tách tệp |
|---|---|---|
| `GET /api/bookings` & `?owner=Nam` | Lọc danh sách theo `owner` (`?owner=Nam` chỉ trả lịch của Nam, không lẫn lịch của Hà; `?owner=` trả tất cả); trả đủ **10 trường JSON** (`id`, `roomId`, `roomName` join từ `rooms`, `owner`, `title`, `date`, `startTime`, `endTime`, `status`, `seriesId`); sắp xếp `date ASC, startTime ASC, id ASC`. | Màn `Lịch của tôi` (`MyBookingsView.jsx`) gọi `/api/bookings?owner=Nam` và hiển thị trực tiếp không tự lọc/sắp xếp lại; gãy bộ lọc sẽ lộ lịch của Hà hoặc đảo thứ tự thẻ. |
| `GET /api/rooms` & `?date=YYYY-MM-DD` | Không có `date` trả danh sách phòng cơ bản `{id, name, capacity}` không có `bookedSlots`; có `?date=...` gắn thêm `bookedSlots: [{startTime, endTime}]` sắp `startTime ASC`, **chỉ lấy `status = 'booked'`** (lịch `cancelled` biến mất khỏi `bookedSlots` và mở lại khung giờ để đặt mới). | Toàn bộ API phòng họp chưa có bất kỳ test trực tiếp nào; gãy truy vấn sẽ làm màn `Phòng họp` (`RoomsView.jsx`) báo trống sai hoặc vẫn khóa giờ đã hủy. |
| `POST /api/bookings` (lặp hằng tuần + `skipConflicts` + `roomId` chuỗi) | Trùng một phần khi `skipConflicts: false` phải trả `409` kèm đủ `{error, partialConflict: true, conflictDates, availableDates}` (test cũ chỉ kiểm `conflictDates`); khi `skipConflicts: true` trả `201` `{ok: true, createdCount, seriesId, dates}` và thực sự lưu các tuần trống chung `seriesId`; chấp nhận `roomId` dạng chuỗi `"1"` từ `<select>` của React. | `BookingForm.jsx` kiểm tra `response.status === 409 && result.partialConflict`; thiếu cờ `partialConflict` sẽ làm mất hộp thoại `"Đặt các tuần còn trống"` dù 9 test cũ vẫn xanh. |
| `POST /api/bookings` (trùng toàn bộ & biên `weeks`) | Tất cả các tuần đều trùng (kể cả khi `skipConflicts: true`) trả `409` `{error: 'Tất cả các tuần được chọn đều đã có lịch đặt'}` không có `partialConflict`, không ghi bản ghi nào; `weeks` ngoài `2..12` hoặc không nguyên trả `400`. | Giao diện có thể mở nhầm hộp thoại đặt tuần trống khi số tuần trống bằng 0 hoặc cho lọt số tuần sai quy định. |
| `PATCH` / `POST /api/bookings/:id/cancel` (`scope: 'following'`) | Hủy chuỗi với `scope: 'following'` (chấp nhận cả `PATCH` lẫn `POST`): chỉ hủy các buổi **chưa bắt đầu** có `date >= buổi đang chọn` trong cùng `seriesId` (giữ nguyên các buổi trước ngày chọn, các buổi đã qua/đã bắt đầu và các chuỗi khác), đồng thời trả đúng mảng số `cancelledIds`. | `MyBookingsView.jsx` dùng `new Set(result.cancelledIds)` để đổi trạng thái nhiều thẻ cùng lúc; sai `cancelledIds` hoặc gãy lọc chuỗi sẽ hủy nhầm hoặc hiển thị sai trên UI. |
| `GET /api/health` & `/api/*` không khớp | `/api/health` trả `200` `{ok: true}`; đường dẫn `/api/...` không tồn tại trả `404` `{error: 'Không tìm thấy'}`. | Gãy nhánh điều hướng API khi rút gọn `server/index.js`. |

---

## 2. Kiểm chứng trước khi viết thêm test: làm hỏng một chỗ và thấy test gốc vẫn xanh

- **Chỗ làm hỏng thử:** Trong `server/index.js`, sửa dòng đọc tham số lọc người đặt của `GET /api/bookings` từ `const owner = url.searchParams.get('owner');` thành `const owner = null;` (làm hỏng hoàn toàn bộ lọc `?owner=Nam` của màn `Lịch của tôi` — xem `evidence/02-pre-break-diff.txt`).
- **Kết quả chạy `npm test`:** **`tests 9, pass 9, fail 0`** — toàn bộ 9 test cũ **VẪN XANH** (`evidence/02-pre-break-still-green.txt`), chứng minh bộ test gốc chưa canh hành vi này.
- **Khôi phục:** Chạy `git checkout -- server/index.js` đưa tệp về nguyên trạng trước khi viết test giữ hành vi.

---

## 3. Bổ sung test giữ hành vi (`tests/booking-characterization.test.js`) và làm hỏng từng chỗ để thấy Đỏ

Trước khi tách mã, giao Codex tạo tệp `tests/booking-characterization.test.js` gồm **10 test mới** canh đủ 5 nhóm hành vi ở mục 1. Chạy `npm test` lần đầu: **`tests 19, pass 19, fail 0`** — xanh ngay với mã nguồn hiện có (`evidence/03-char-tests-green.txt`).

Vì các test giữ hành vi xanh ngay, tiến hành làm hỏng lần lượt **4 chỗ** trong `server/index.js` để xác nhận mỗi nhóm test mới đều bắt được lỗi (chuyển Đỏ):

| Lần thử | Chỗ làm hỏng tạm thời trong `server/index.js` | Kết quả `npm test` | Test chuyển ĐỎ bắt được lỗi | Minh chứng |
|---|---|---|---|---|
| 1 | Đổi `const owner = url.searchParams.get('owner')` thành `const owner = null` ở `GET /api/bookings` | **ĐỎ** (`pass 18, fail 1`) | `GET /api/bookings trả đủ 10 trường, lọc đúng owner và sắp theo ngày, giờ, ID` | `evidence/04-break1-owner-filter.txt` |
| 2 | Bỏ `AND status = 'booked'` khỏi truy vấn `bookedSlots` của `GET /api/rooms?date=...` | **ĐỎ** (`pass 18, fail 1`) | `GET /api/rooms chỉ gắn bookedSlots khi lọc ngày, bỏ giờ đã hủy và cho đặt lại` | `evidence/04-break2-rooms-bookedslots.txt` |
| 3 | Đổi `if (conflictDates.length > 0 && !skipConflicts)` thành `if (conflictDates.length > 0)` (bỏ qua cờ `skipConflicts`) | **ĐỎ** (`pass 18, fail 1`) | `trùng một phần với roomId dạng chuỗi, chỉ lưu các tuần trống sau khi xác nhận skipConflicts` | `evidence/04-break3-skipconflicts.txt` |
| 4 | Vô hiệu hóa nhánh `scope === 'following'` trong `/api/bookings/:id/cancel` | **ĐỎ** (`pass 15, fail 4`) | Cả 4 test `PATCH`/`POST following từ giữa chuỗi...` và `...từ buổi đã qua...` | `evidence/04-break4-cancel-following.txt` |

Sau 4 lần kiểm chứng, khôi phục `server/index.js` (`git checkout -- server/index.js`), chạy lại `npm test` xác nhận **`19/19 pass`**, rồi **commit riêng tệp test** tại commit `7cb389e` (`test: add characterization tests for booking API behaviors`).

---

## 4. Tách `server/bookings.js` mà không đổi hành vi và không sửa tệp test

### 4.1. Phân chia trách nhiệm sau khi tách

| Tệp | Số dòng | Trách nhiệm |
|---|---:|---|
| `server/index.js` | 112 | Khởi tạo HTTP server, đọc JSON request (`readJsonBody`), trả JSON/static frontend (`send`, `serveFrontend`), định tuyến `/api/health`, `/api/rooms`, `/api/bookings`, `/api/bookings/:id/cancel` sang `server/bookings.js`. |
| `server/bookings.js` | 159 | Toàn bộ nghiệp vụ và truy vấn SQLite cho phòng & lịch đặt: `listRooms(date)`, `listBookings(owner)`, `createBooking(input)` (đơn & lặp hằng tuần có transaction), `cancelBooking(bookingId, scope)` (kiểm tra chưa bắt đầu theo giờ địa phương máy chủ). |

### 4.2. Kết quả kiểm tra sau khi tách (trước khi commit)

- **`npm test`** (`evidence/05-after-extract-test.txt`): **`tests 19, pass 19, fail 0`**.
- **`git status`** (`evidence/05-git-status-extract.txt`):
  ```text
  Changes not staged for commit:
  	modified:   server/index.js

  Untracked files:
  	server/bookings.js
  ```
- **`git diff --stat -- tests`** (`evidence/05-git-diff-stat-tests.txt`): **trống hoàn toàn (`0` dòng thay đổi)** — không chạm vào bất kỳ tệp test nào trong lúc tách.
- Commit bước tách tệp: `edc809b` (`refactor: extract booking handlers into server/bookings.js`).

---

## 5. Kiểm thử thực tế trên giao diện Web qua 3 màn hình

Khởi chạy `npm run server` (cổng `5191`) và `npm run dev` (`http://localhost:5190`), đi qua kiểm tra và chụp ảnh đủ 3 màn hình (không phát sinh bất kỳ lỗi console hay giao diện nào):

| Màn hình | Thao tác & Nội dung kiểm tra trên trình duyệt | Kết quả quan sát | Ảnh chụp minh chứng |
|---|---|---|---|
| **1. `Đặt phòng`** | Chọn `Phòng Sen`, nhập `Họp rà soát sau khi tách module`, ngày `31/12/2026`, giờ `09:00–10:00`, bấm `Đặt phòng`. | API trả `201`, hiện thông báo xanh **`Đã đặt phòng`**. | `evidence/06-screen-dat-phong.png` |
| **2. `Phòng họp`** | Chuyển sang tab `Phòng họp` (lọc `Ngày: 14/12/2026`). | Hiển thị đủ 3 thẻ: `Phòng Sen` (`09:00–10:00 đã đặt`), `Phòng Trúc` (`13:30–14:30 đã đặt`), `Phòng Mai` (`Còn trống cả ngày`). | `evidence/07-screen-phong-hop.png` |
| **3. `Lịch của tôi`** | Chuyển sang tab `Lịch của tôi`. | Hiển thị đúng 3 thẻ lịch của `Nam` (`Họp nhóm tuần`, `Demo cho khách`, và lịch mới `Họp rà soát sau khi tách module` `31/12/2026 · 09:00–10:00` trạng thái `Đã đặt`), không lẫn lịch `Phỏng vấn` của `Hà`. | `evidence/08-screen-lich-cua-toi.png` |

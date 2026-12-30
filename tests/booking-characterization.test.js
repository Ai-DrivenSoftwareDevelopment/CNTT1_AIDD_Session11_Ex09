import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';
import {startTestServer} from './support/app-server.js';

let app;
beforeEach(async (t) => {
  app = await startTestServer();
  t.after(app.stop);
});

async function get(path) {
  const {status, body} = await app.api(path);
  assert.equal(status, 200, path);
  return body;
}

async function createBooking(fields) {
  const {status, body} = await app.book(fields);
  assert.equal(status, 201, body.error);
  return body;
}

test('GET /api/bookings trả đủ 10 trường, lọc đúng owner và sắp theo ngày, giờ, ID', async () => {
  const date = '2099-01-01';
  // Tạo ngược thứ tự thời gian, hai lịch cùng giờ có thứ tự ID ngược thứ tự phòng.
  await createBooking({date: '2099-01-02', title: 'Ngày sau'});
  await createBooking({date, title: 'Buổi chiều', startTime: '14:00', endTime: '15:00'});
  await createBooking({date, title: 'Lịch của Hà', owner: 'Hà', roomId: 3});
  await createBooking({date, title: 'Nhóm B', roomId: 2});
  await createBooking({date, title: 'Nhóm A', roomId: 1});

  const all = await get('/api/bookings');
  const mine = await get('/api/bookings?owner=Nam');
  const keys = ['id', 'roomId', 'roomName', 'owner', 'title', 'date', 'startTime', 'endTime', 'status', 'seriesId'];
  for (const row of all) {
    assert.deepEqual(Object.keys(row).sort(), [...keys].sort());
    assert.ok(Number.isInteger(row.id));
  }
  const sorted = [...all].sort((a, b) =>
    a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.id - b.id);
  assert.deepEqual(all, sorted);
  assert.deepEqual(all.filter((row) => row.date >= date).map((row) => [row.owner, row.title]), [
    ['Hà', 'Lịch của Hà'], ['Nam', 'Nhóm B'], ['Nam', 'Nhóm A'], ['Nam', 'Buổi chiều'], ['Nam', 'Ngày sau'],
  ]);
  assert.deepEqual(mine, all.filter((row) => row.owner === 'Nam'));
  assert.deepEqual(await get('/api/bookings?owner=H%C3%A0'), all.filter((row) => row.owner === 'Hà'));
  assert.deepEqual(await get('/api/bookings?owner='), all);
});

test('GET /api/rooms chỉ gắn bookedSlots khi lọc ngày, bỏ giờ đã hủy và cho đặt lại', async () => {
  const date = '2099-02-10';
  const morning = {startTime: '08:00', endTime: '09:00'};
  const afternoon = {startTime: '14:00', endTime: '15:30'};
  const booking = {date, title: 'Lịch cần hủy', ...afternoon};
  await createBooking(booking);
  await createBooking({date, owner: 'Hà', ...morning});
  await createBooking({date: '2099-02-11', roomId: 1});

  const rooms = await get('/api/rooms');
  assert.ok(rooms.some((room) => room.id === 1));
  for (const room of rooms) assert.equal(Object.hasOwn(room, 'bookedSlots'), false);

  async function checkSlots(slots) {
    const byDate = await get(`/api/rooms?date=${date}`);
    assert.deepEqual(byDate, rooms.map((room) => ({...room, bookedSlots: room.id === 1 ? slots : []})));
  }

  await checkSlots([morning, afternoon]);
  const target = (await app.listBookings()).find((row) => row.title === booking.title);
  const cancelled = await app.api(`/api/bookings/${target.id}/cancel`, 'PATCH', {scope: 'single'});
  assert.equal(cancelled.status, 200);
  await checkSlots([morning]);
  await createBooking({...booking, title: 'Đặt lại'});
  await checkSlots([morning, afternoon]);
});

test('trùng một phần với roomId dạng chuỗi, chỉ lưu các tuần trống sau khi xác nhận skipConflicts', async () => {
  const request = {roomId: '1', date: '2099-04-06', title: 'Họp dự án', repeatWeekly: true, weeks: 5};
  const conflictDates = ['2099-04-13', '2099-04-27'];
  const availableDates = ['2099-04-06', '2099-04-20', '2099-05-04'];
  for (const date of conflictDates) await createBooking({date, owner: 'Hà'});
  const before = await app.listBookings();

  const conflict = await app.book({...request, skipConflicts: false});
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.body, {
    error: 'Một số tuần đã có lịch đặt', partialConflict: true, conflictDates, availableDates,
  });
  assert.deepEqual(await app.listBookings(), before);

  const result = await createBooking({...request, skipConflicts: true});
  const {seriesId} = result;
  assert.equal(typeof seriesId, 'string');
  assert.ok(seriesId.length > 0);
  assert.deepEqual(result, {ok: true, createdCount: 3, seriesId, dates: availableDates});

  // Đọc lại qua GET để kiểm tra các dòng đã ghi độc lập với kết quả POST.
  const after = await app.listBookings();
  assert.deepEqual(after.filter((row) => row.title !== request.title), before);
  const saved = after.filter((row) => row.title === request.title);
  assert.deepEqual(saved.map(({id, ...row}) => row), availableDates.map((date) => ({
    roomId: 1, roomName: 'Phòng Sen', owner: 'Nam', title: request.title, date,
    startTime: '09:00', endTime: '10:00', status: 'booked', seriesId,
  })));
});

test('trùng toàn bộ trả 409, không có partialConflict và không ghi thêm kể cả khi bỏ qua tuần trùng', async () => {
  const request = {date: '2099-05-10', repeatWeekly: true, weeks: 2};
  await createBooking({...request, owner: 'Hà'});
  const before = await app.listBookings();
  for (const skipConflicts of [false, true]) {
    const response = await app.book({...request, title: 'Trùng toàn bộ', skipConflicts});
    assert.equal(response.status, 409);
    assert.deepEqual(response.body, {error: 'Tất cả các tuần được chọn đều đã có lịch đặt'});
    assert.deepEqual(await app.listBookings(), before);
  }
});

for (const weeks of [1, 13]) {
  test(`lặp ${weeks} tuần ngoài khoảng 2–12 trả 400 và không tạo lịch`, async () => {
    const before = await app.listBookings();
    const response = await app.book({repeatWeekly: true, weeks});
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {error: 'Số tuần lặp phải là số nguyên từ 2 đến 12'});
    assert.deepEqual(await app.listBookings(), before);
  });
}

async function checkFollowing(method, date, targetIndex) {
  const request = {date, repeatWeekly: true, weeks: 3};
  const {seriesId} = await createBooking({...request, roomId: 3, title: 'Chuỗi cần hủy'});
  await createBooking({...request, roomId: 2, title: 'Chuỗi khác cùng giờ'});
  const before = await app.listBookings();
  const series = before.filter((row) => row.seriesId === seriesId);
  assert.equal(series.length, 3);
  assert.ok(series.every((row) => row.status === 'booked' && Number.isInteger(row.id)));

  const target = series[targetIndex];
  const response = await app.api(`/api/bookings/${target.id}/cancel`, method, {scope: 'following'});
  assert.equal(response.status, 200);
  // Cả hai tình huống đều phải giữ buổi đầu và chỉ hủy buổi thứ hai, thứ ba.
  const cancelledIds = [series[1].id, series[2].id];
  assert.deepEqual(response.body, {ok: true, id: target.id, status: 'cancelled', cancelledIds});
  assert.deepEqual(await app.listBookings(), before.map((row) =>
    cancelledIds.includes(row.id) ? {...row, status: 'cancelled'} : row));
}

for (const method of ['PATCH', 'POST']) {
  test(`${method} following từ giữa chuỗi giữ nguyên buổi trước và chuỗi khác`, async () => {
    await checkFollowing(method, '2099-06-01', 1);
  });

  test(`${method} following từ buổi đã qua chỉ hủy các buổi chưa bắt đầu`, async () => {
    // Cách hôm nay vài ngày để không phụ thuộc giờ chạy hay chênh lệch ngày UTC và giờ địa phương.
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await checkFollowing(method, threeDaysAgo, 0);
  });
}

/* Connects the Sogo pages to the NestJS REST API (login, booking, my reservations, admin) */
var TOKEN_KEY = 'hotelToken', USER_KEY = 'hotelUser';

function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function msg(text, ok) {
  var el = document.getElementById('msg');
  if (!el) return;
  el.innerHTML = '<div class="alert alert-' + (ok ? 'success' : 'danger') + '">' + esc(text) + '</div>';
}

/* ---------- session (token kept in localStorage) ---------- */
function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
function getUser() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; } }
function setSession(token, user) { try { localStorage.setItem(TOKEN_KEY, token); localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch (e) {} }
function clearSession() { try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) {} }
function logout() { clearSession(); location.href = 'login.html'; }
function currentPage() { return location.pathname.split('/').pop() + location.search; }
function goLogin() { location.href = 'login.html?next=' + encodeURIComponent(currentPage()); }
function safeNext(n) { return n && /^[a-z0-9-]+\.html(\?[^#]*)?$/i.test(n) ? n : null; }

/* Pages marked <body data-auth="user|admin"> need a login first. */
function requireAuth() {
  var need = document.body.getAttribute('data-auth');
  if (!need) return true;
  var u = getUser();
  if (!getToken() || !u) { goLogin(); return false; }
  if (need === 'admin' && u.role !== 'ADMIN') { location.href = 'reservation.html'; return false; }
  return true;
}

async function call(url, method, body, opts) {
  opts = opts || {};
  var headers = { 'Content-Type': 'application/json' };
  if (getToken()) headers['Authorization'] = 'Bearer ' + getToken();
  var res = await fetch(url, { method: method || 'GET', headers: headers, body: body ? JSON.stringify(body) : undefined });
  var data = await res.json().catch(function () { return {}; });
  if (res.status === 401 && !opts.noRedirect) { clearSession(); goLogin(); throw new Error('not signed in'); }
  if (!res.ok) {
    msg('Error ' + res.status + ': ' + [].concat(data.message || 'Request failed').join(', '), false);
    throw new Error('request failed');
  }
  return data;
}

var badge = { PENDING: 'warning', CONFIRMED: 'success', CANCELLED: 'danger' };
function statusBadge(s) { return '<span class="badge badge-' + badge[s] + '">' + s + '</span>'; }
function day(d) { return String(d).slice(0, 10); }

/* ---------- shared navigation (same on every page) ---------- */
function buildNav() {
  var $menu = $('.site-navbar ul.menu');
  if (!$menu.length) return;
  var u = getUser();
  if (u && getToken()) {
    $menu.append(u.role === 'ADMIN'
      ? '<li><a href="admin.html">Admin</a></li>'
      : '<li><a href="my-reservations.html">My Reservations</a></li>');
    $menu.append('<li><a href="#" id="logoutLink">Logout (' + esc(u.name) + ')</a></li>');
    $('#logoutLink').on('click', function (e) { e.preventDefault(); logout(); });
  } else {
    $menu.append('<li><a href="login.html">Login</a></li>');
  }
}

/* ---------- login / register ---------- */
function afterLogin(data) {
  setSession(data.token, data.user);
  var next = safeNext(new URLSearchParams(location.search).get('next'));
  location.href = data.user.role === 'ADMIN' ? 'admin.html' : (next || 'reservation.html');
}

function setupLoginPage() {
  if (getToken() && getUser()) { afterLogin({ token: getToken(), user: getUser() }); return; }
  $('#loginForm').on('submit', function (e) {
    e.preventDefault();
    call('/auth/login', 'POST', { email: $('#loginEmail').val().trim(), password: $('#loginPassword').val() }, { noRedirect: true })
      .then(afterLogin).catch(function () {});
  });
  $('#registerForm').on('submit', function (e) {
    e.preventDefault();
    call('/auth/register', 'POST', { name: $('#regName').val().trim(), email: $('#regEmail').val().trim(), password: $('#regPassword').val() }, { noRedirect: true })
      .then(afterLogin).catch(function () {});
  });
}

/* ---------- booking ---------- */
function todayStr() {
  var d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* Returns an error message for bad dates, or '' when they are fine (ISO yyyy-mm-dd strings compare correctly). */
function dateError(a, b) {
  var re = /^\d{4}-\d{2}-\d{2}$/;
  if (a && !re.test(a)) return 'Check-in must be a date like 2026-12-20.';
  if (b && !re.test(b)) return 'Check-out must be a date like 2026-12-23.';
  if (a && a < todayStr()) return 'Check-in date cannot be in the past. Please choose today or a later date.';
  if (b && b < todayStr()) return 'Check-out date cannot be in the past. Please choose a later date.';
  if (a && b && b <= a) return 'Check-out must be after check-in.';
  return '';
}

function resetRooms(text) { $('#roomSel').html('<option value="">' + esc(text) + '</option>'); }

/* Rooms load automatically as soon as both valid dates are chosen. */
async function loadRooms() {
  var a = $('#checkin_date').val(), b = $('#checkout_date').val();
  if (!a || !b) { resetRooms('Select your dates to see available rooms'); return; }
  var err = dateError(a, b);
  if (err) { resetRooms('Select valid dates to see available rooms'); return msg(err, false); }
  var rooms = await call('/rooms/availability?checkIn=' + encodeURIComponent(a) + '&checkOut=' + encodeURIComponent(b));
  $('#roomSel').html(rooms.length
    ? rooms.map(function (r) { return '<option value="' + r.id + '">' + esc(r.name) + ' (' + esc(r.type) + ') $' + r.pricePerNight + '</option>'; }).join('')
    : '<option value="">No rooms available for these dates</option>');
  msg(rooms.length + ' room(s) available.', rooms.length > 0);
}

async function reserve(e) {
  e.preventDefault();
  var a = $('#checkin_date').val(), b = $('#checkout_date').val(), roomId = $('#roomSel').val();
  if (!a || !b) return msg('Pick check-in and check-out dates first.', false);
  var err = dateError(a, b);
  if (err) return msg(err, false);
  if (!roomId) return msg('Choose an available room first.', false);
  var r = await call('/reservations', 'POST', { roomId: Number(roomId), checkIn: a, checkOut: b });
  location.href = 'reservation-confirmed.html?id=' + r.id;
}

var lastKey = '';
function setupBookingPage() {
  var u = getUser();
  $('#bookingAs').text('Booking as ' + u.name + ' (' + u.email + ')');
  $('#resForm').on('submit', function (e) { reserve(e).catch(function () {}); });
  // Fires for picked and typed dates. A past date is rejected with an error and the field is cleared.
  $('#checkin_date, #checkout_date').on('changeDate change', function () {
    var $f = $(this), v = $f.val();
    if (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && v < todayStr()) {
      $f.val('');
      resetRooms('Select your dates to see available rooms');
      return msg((this.id === 'checkin_date' ? 'Check-in' : 'Check-out') + ' date cannot be in the past. Please choose today or a later date.', false);
    }
    var key = $('#checkin_date').val() + '|' + $('#checkout_date').val();
    if (key === lastKey) return; // changeDate and change both fire for one pick
    lastKey = key;
    loadRooms().catch(function () {});
  });
  var q = new URLSearchParams(location.search);
  if (q.get('checkIn') && q.get('checkOut')) {
    $('#checkin_date').val(q.get('checkIn')); $('#checkout_date').val(q.get('checkOut'));
    loadRooms().catch(function () {});
  }
}

/* ---------- "Reservation made" page ---------- */
function renderConfirmation(r, confirming) {
  var u = getUser();
  $('#confirmCard').html(
    '<div style="width:70px;height:70px;line-height:70px;border-radius:50%;background:#28a745;color:#fff;font-size:36px;margin:0 auto 20px">&#10003;</div>' +
    '<h2 class="heading mb-3">Reservation made!</h2>' +
    '<p class="mb-4">Thank you, ' + esc(u.name) + '. Your reservation <strong>#' + r.id + '</strong> has been received.' +
    (confirming ? ' <span class="text-muted">Confirming...</span>' : '') + '</p>' +
    '<table class="table text-left mb-4"><tbody>' +
    '<tr><th>Room</th><td>' + esc(r.room.name) + ' (' + esc(r.room.type) + ')</td></tr>' +
    '<tr><th>Check In</th><td>' + day(r.checkIn) + '</td></tr>' +
    '<tr><th>Check Out</th><td>' + day(r.checkOut) + '</td></tr>' +
    '<tr><th>Status</th><td>' + statusBadge(r.status) + '</td></tr></tbody></table>' +
    '<h4 class="mb-3">Would you like to view your reservations?</h4>' +
    '<a href="my-reservations.html" class="btn btn-primary text-white py-2 px-4 mr-2">Yes, show my reservations</a>' +
    '<a href="index.html" class="btn btn-outline-primary py-2 px-4">No, back to home</a>');
}

function setupConfirmedPage() {
  var id = new URLSearchParams(location.search).get('id');
  if (!id) { location.href = 'my-reservations.html'; return; }
  var tries = 0;
  function load() {
    call('/reservations/' + encodeURIComponent(id)).then(function (r) {
      var waiting = r.status === 'PENDING' && tries++ < 10; // RabbitMQ consumer confirms it a moment later
      renderConfirmation(r, waiting);
      if (waiting) setTimeout(load, 1000);
    }).catch(function () { $('#confirmCard').html('<p class="mb-3">We could not load this reservation.</p><a href="my-reservations.html" class="btn btn-primary text-white">Go to my reservations</a>'); });
  }
  load();
}

/* ---------- my reservations ---------- */
async function loadMine() {
  var res = await call('/reservations/mine');
  $('#mineBody').html(res.length ? res.map(function (r) {
    return '<tr><td>' + r.id + '</td><td>' + esc(r.room.name) + '</td><td>' + day(r.checkIn) + '</td><td>' + day(r.checkOut) + '</td><td>' + statusBadge(r.status) + '</td><td>' +
      (r.status !== 'CANCELLED' ? '<button class="btn btn-sm btn-outline-danger" data-cancel="' + r.id + '">Cancel</button>' : '') + '</td></tr>';
  }).join('') : '<tr><td colspan="6" class="text-center text-muted">You have no reservations yet.</td></tr>');
}

function setupMinePage() {
  loadMine().catch(function () {});
  $('#mineBody').on('click', '[data-cancel]', function () {
    var id = $(this).data('cancel');
    if (!confirm('Cancel reservation #' + id + '?')) return;
    call('/reservations/' + id + '/cancel', 'PATCH')
      .then(function () { msg('Reservation #' + id + ' cancelled.', true); loadMine(); setTimeout(loadMine, 1500); })
      .catch(function () {});
  });
}

/* ---------- admin ---------- */
async function loadAdmin() {
  var res = await call('/reservations');
  $('#resBody').html(res.length ? res.map(function (r) {
    return '<tr><td>' + r.id + '</td><td>' + esc(r.customer.name) + '<br><small class="text-muted">' + esc(r.customer.email) + '</small></td><td>' + esc(r.room.name) + '</td><td>' +
      day(r.checkIn) + '</td><td>' + day(r.checkOut) + '</td><td>' + statusBadge(r.status) + '</td><td>' +
      (r.status !== 'CANCELLED' ? '<button class="btn btn-sm btn-outline-danger" data-admin-cancel="' + r.id + '">Cancel</button>' : '') + '</td></tr>';
  }).join('') : '<tr><td colspan="7" class="text-center text-muted">No reservations yet.</td></tr>');

  var rooms = await call('/rooms');
  $('#roomBody').html(rooms.length ? rooms.map(function (r) {
    return '<tr><td>' + r.id + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.type) + '</td><td>$' + r.pricePerNight + '</td><td>' +
      (r.bookedNow ? '<span class="badge badge-danger">Booked now</span>' : '<span class="badge badge-success">Available now</span>') +
      '</td><td>' + r.upcomingBookings + '</td></tr>';
  }).join('') : '<tr><td colspan="6" class="text-center text-muted">No rooms yet. Add one above.</td></tr>');

  var customers = await call('/customers');
  $('#custBody').html(customers.map(function (c) {
    return '<tr><td>' + c.id + '</td><td>' + esc(c.name) + '</td><td>' + esc(c.email) + '</td><td>' + c.role + '</td></tr>';
  }).join(''));

  var ev = await call('/events');
  $('#evBody').html(ev.length ? ev.map(function (e) {
    return '<tr><td>' + new Date(e.createdAt).toLocaleString() + '</td><td>' + esc(e.event) + '</td><td><code>' + esc(JSON.stringify(e.payload)) + '</code></td></tr>';
  }).join('') : '<tr><td colspan="3" class="text-center text-muted">No events yet.</td></tr>');
}

function setupAdminPage() {
  loadAdmin().catch(function () {});
  $('#roomForm').on('submit', function (e) {
    e.preventDefault();
    call('/rooms', 'POST', { name: $('#rname').val(), type: $('#rtype').val(), pricePerNight: Number($('#rprice').val()) })
      .then(function () { msg('Room added.', true); $('#roomForm')[0].reset(); loadAdmin(); }).catch(function () {});
  });
  $('#resBody').on('click', '[data-admin-cancel]', function () {
    var id = $(this).data('admin-cancel');
    if (!confirm('Cancel reservation #' + id + '?')) return;
    call('/reservations/' + id + '/cancel', 'PATCH')
      .then(function () { msg('Reservation #' + id + ' cancelled.', true); loadAdmin(); setTimeout(loadAdmin, 1500); })
      .catch(function () {});
  });
}

/* ---------- availability bar on the home / rooms pages ---------- */
function setupAvailabilityBar() {
  $('#availForm').on('submit', function (e) {
    e.preventDefault();
    var a = $('#checkin_date').val(), b = $('#checkout_date').val();
    if (!a || !b) return alert('Pick a check-in date and a later check-out date.');
    var err = dateError(a, b);
    if (err) return alert(err);
    location.href = 'reservation.html?checkIn=' + a + '&checkOut=' + b;
  });
}

$(function () {
  buildNav();
  setupAvailabilityBar();
  if (!requireAuth()) return;
  if ($('#loginForm').length) setupLoginPage();
  if ($('#resForm').length) setupBookingPage();
  if ($('#confirmCard').length) setupConfirmedPage();
  if ($('#mineBody').length) setupMinePage();
  if ($('#roomForm').length) setupAdminPage();
});

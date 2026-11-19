// Script nhỏ của CMS (file riêng vì CSP không cho script nội tuyến)
document.addEventListener('submit', function (e) {
  var msg = e.target.getAttribute('data-confirm') || (e.submitter && e.submitter.getAttribute('data-confirm'));
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// Ô "chọn tất cả": tích/bỏ tích mọi ô cùng tên (data-check-all="ids")
document.addEventListener('change', function (e) {
  var all = e.target;
  if (!all.matches || !all.matches('input[data-check-all]')) return;
  var name = all.getAttribute('data-check-all');
  var boxes = document.querySelectorAll('input[type=checkbox][name="' + name + '"]');
  for (var i = 0; i < boxes.length; i++) boxes[i].checked = all.checked;
});

// Chọn file .txt → đọc ngay trên trình duyệt và đưa vào ô dán (máy chủ chỉ nhận chữ)
document.addEventListener('change', function (e) {
  var input = e.target;
  if (!input.matches || !input.matches('input[type=file][data-fill]')) return;
  var target = document.getElementById(input.getAttribute('data-fill'));
  var file = input.files && input.files[0];
  if (!target || !file) return;
  if (file.size > 1024 * 1024) { window.alert('File quá lớn (tối đa 1 MB).'); input.value = ''; return; }
  var reader = new FileReader();
  reader.onload = function () { target.value = String(reader.result || ''); };
  reader.readAsText(file, 'utf-8');
});

// QR thử trên trang Cài đặt: cập nhật ngay khi đổi ngân hàng/số tài khoản (để quét kiểm tra TRƯỚC khi lưu)
document.addEventListener('input', updateQr);
document.addEventListener('change', updateQr);
function updateQr(e) {
  var form = e.target.closest && e.target.closest('[data-qr-form]');
  if (!form) return;
  var sel = form.querySelector('[data-qr-bin]'), custom = form.querySelector('[data-qr-bin-custom]');
  var acc = form.querySelector('[data-qr-account]'), img = form.querySelector('[data-qr-img]');
  if (!sel || !acc || !img) return;
  var bin = sel.value === 'khac' ? custom.value.trim() : sel.value;
  var account = acc.value.replace(/\s+/g, '');
  if (/^[0-9]{6}$/.test(bin) && /^[A-Za-z0-9]{4,24}$/.test(account)) {
    img.src = '/settings/bank-qr.png?bin=' + encodeURIComponent(bin) + '&account=' + encodeURIComponent(account);
  }
}

// Đổi giao diện sáng/tối (nhớ bằng cookie để lần sau mở trang không bị nháy)
document.addEventListener('click', function (e) {
  var btn = e.target.closest && e.target.closest('[data-theme-toggle]');
  if (!btn) return;
  var root = document.documentElement;
  var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  document.cookie = 'cms_theme=' + next + '; Path=/; Max-Age=31536000; SameSite=Strict';
  btn.textContent = next === 'dark' ? '☀️' : '🌙';
});

// Nút "📱 Gửi mã qua Telegram" trong ô xác nhận: gửi mã mà không rời trang (giữ nguyên dữ liệu đang nhập)
document.addEventListener('click', function (e) {
  var btn = e.target.closest && e.target.closest('[data-send-code]');
  if (!btn) return;
  e.preventDefault();
  var form = btn.form;
  var status = btn.parentNode.querySelector('[data-code-status]');
  var csrf = form.querySelector('input[name=_csrf]');
  btn.disabled = true;
  if (status) status.textContent = 'Đang gửi mã...';
  fetch('/confirm-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: '_csrf=' + encodeURIComponent(csrf ? csrf.value : ''),
    credentials: 'same-origin',
  }).then(function (r) { return r.json(); }).then(function (j) {
    if (status) status.textContent = j.message;
    var input = form.querySelector('input[name=password]');
    if (j.ok && input) input.focus();
  }).catch(function () {
    if (status) status.textContent = 'Không gửi được mã. Hãy thử lại.';
  }).then(function () { setTimeout(function () { btn.disabled = false; }, 3000); });
});

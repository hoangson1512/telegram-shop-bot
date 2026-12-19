// Script nhỏ của CMS (file riêng vì CSP không cho script nội tuyến)

var bulkPriceForm = document.querySelector('[data-bulk-price-form]');
if (bulkPriceForm) {
  var updateBulkPriceFields = function () {
    var auto = bulkPriceForm.querySelector('[data-bulk-price-mode]').value === 'auto';
    var operation = bulkPriceForm.querySelector('[data-bulk-price-operation]');
    operation.disabled = auto;
    bulkPriceForm.querySelector('[data-bulk-price-value]').disabled = auto || operation.value === 'keep';
  };
  var invalidatePricePreview = function () {
    updateBulkPriceFields();
    var confirm = document.querySelector('[data-bulk-price-confirm]');
    if (confirm) {
      confirm.querySelector('button[type="submit"]').disabled = true;
      document.querySelector('[data-price-preview-status]').hidden = false;
    }
  };
  bulkPriceForm.addEventListener('input', invalidatePricePreview);
  bulkPriceForm.addEventListener('change', invalidatePricePreview);
  updateBulkPriceFields();
}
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

// Chọn ảnh sản phẩm → thu nhỏ trên trình duyệt (tối đa 1280px, JPG) rồi đưa vào ô ẩn để gửi đi
document.addEventListener('change', function (e) {
  var input = e.target;
  if (!input.matches || !input.matches('input[type=file][data-image-to]')) return;
  var target = document.getElementById(input.getAttribute('data-image-to'));
  var preview = document.querySelector('[data-image-preview="' + input.getAttribute('data-image-to') + '"]');
  var file = input.files && input.files[0];
  if (!target || !file) return;
  if (!/^image\//.test(file.type)) { window.alert('Hãy chọn file ảnh (JPG, PNG, WEBP).'); input.value = ''; return; }
  if (file.size > 20 * 1024 * 1024) { window.alert('Ảnh quá lớn (tối đa 20 MB).'); input.value = ''; return; }
  var reader = new FileReader();
  reader.onload = function () {
    var img = new Image();
    img.onload = function () {
      var max = 1280, w = img.width, h = img.height;
      if (w > max || h > max) { var r = Math.min(max / w, max / h); w = Math.round(w * r); h = Math.round(h * r); }
      var canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      var c = canvas.getContext('2d');
      c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); // nền trắng cho ảnh PNG trong suốt
      c.drawImage(img, 0, 0, w, h);
      var data = canvas.toDataURL('image/jpeg', 0.85);
      target.value = data;
      if (preview) { preview.src = data; preview.hidden = false; }
    };
    img.onerror = function () { window.alert('Không đọc được ảnh này.'); input.value = ''; };
    img.src = String(reader.result || '');
  };
  reader.readAsDataURL(file);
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

// Bộ lọc chỉ gửi GET; không dùng ô chuyển danh mục trong form sửa hàng loạt.
document.addEventListener('change', function (e) {
  if (e.target.matches && e.target.matches('[data-product-category-filter]') && e.target.form) {
    e.target.form.requestSubmit();
  }
});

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


// Tìm nút menu và mở đúng phần chỉnh khi truy cập đường dẫn trong trang.
document.addEventListener('input', function (event) {
  if (!event.target.matches('[data-menu-filter]')) return;
  var query = event.target.value.trim().toLocaleLowerCase('vi');
  document.querySelectorAll('[data-menu-list] tr').forEach(function (row) {
    row.hidden = !row.textContent.toLocaleLowerCase('vi').includes(query);
  });
});
function openMenuSection(hash) {
  var target = document.getElementById((typeof hash === 'string' ? hash : location.hash).slice(1));
  if (!target) return;
  var section = target;
  while (section) {
    if (section.tagName === 'DETAILS') section.open = true;
    section = section.parentElement;
  }
  target.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', openMenuSection);
document.addEventListener('DOMContentLoaded', function () {
  openMenuSection();
  if (document.querySelector('.alert-bad')) document.querySelectorAll('.menu-section').forEach(function (section) { section.open = true; });
});

document.addEventListener('click', function (event) {
  var link = event.target.closest && event.target.closest('a[href^="#"]');
  if (link) openMenuSection(link.getAttribute('href'));
});


// Tìm cài đặt theo tên / mô tả, giữ trạng thái thu gọn ban đầu khi xóa từ khóa.
document.addEventListener('input', function (event) {
  if (!event.target.matches('[data-settings-filter]')) return;
  var normalize = function (text) { return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd'); };
  var query = normalize(event.target.value.trim());
  var found = 0;
  document.querySelectorAll('[data-settings-list] .settings-section').forEach(function (section) {
    if (query) {
      if (section.dataset.searchOpen === undefined) section.dataset.searchOpen = section.open ? '1' : '0';
      var matches = normalize(section.textContent).includes(query);
      section.hidden = !matches;
      if (matches) { section.open = true; found++; }
    } else {
      section.hidden = false;
      if (section.dataset.searchOpen !== undefined) section.open = section.dataset.searchOpen === '1';
      delete section.dataset.searchOpen;
    }
  });
  var empty = document.querySelector('[data-settings-empty]');
  if (empty) empty.hidden = !query || found > 0;
});

// Trang sản phẩm: thanh sửa hàng loạt và nhãn cột trên điện thoại.
function updateProductSelection() {
  var form=document.getElementById('bulk');
  if (!form) return;
  var boxes=Array.from(document.querySelectorAll('input[name="ids"][form="bulk"]'));
  var count=boxes.filter(function(x){return x.checked;}).length;
  form.hidden=count===0;
  var label=form.querySelector('[data-selection-count]');
  if(label) label.textContent='Đã chọn '+count+' sản phẩm';
  var all=document.querySelector('[data-check-all="ids"]');
  if(all){all.checked=boxes.length>0 && count===boxes.length;all.indeterminate=count>0 && count<boxes.length;}
}
document.addEventListener('change',function(e){if(e.target.matches('input[name="ids"],input[data-check-all="ids"]')) updateProductSelection();});
updateProductSelection();
var productTable=document.querySelector('.product-list');
if(productTable){
  var labels=Array.from(productTable.querySelectorAll('thead th')).map(function(x){return x.textContent.trim();});
  productTable.querySelectorAll('tbody tr').forEach(function(row){Array.from(row.cells).forEach(function(cell,i){cell.setAttribute('data-label',labels[i]);});});
}

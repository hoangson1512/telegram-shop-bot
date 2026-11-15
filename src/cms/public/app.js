// Script nhỏ của CMS (file riêng vì CSP không cho script nội tuyến)
document.addEventListener('submit', function (e) {
  var msg = e.target.getAttribute('data-confirm') || (e.submitter && e.submitter.getAttribute('data-confirm'));
  if (msg && !window.confirm(msg)) e.preventDefault();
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

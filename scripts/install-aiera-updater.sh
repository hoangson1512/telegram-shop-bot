#!/bin/sh
# Chỉ chạy thủ công bằng root trên VPS Aiera sau khi đã đưa source có nút cập nhật lên VPS.
# Không khởi động lại bot; không sửa token, database hoặc mật khẩu.
set -eu
test "$(id -u)" = 0 || { echo 'Cần root.'; exit 1; }
test -f /etc/shop-bot/aiera.env
test -f /etc/systemd/system/aiera.service
test -f /opt/aiera/source/scripts/aiera-update.js
test -f /opt/aiera/source/src/services/aieraUpdate.js
test "$(systemctl show aiera.service -p User --value)" = shopbot-aiera
command -v pkaction >/dev/null || { echo 'Cần cài polkitd trước: apt install -y polkitd'; exit 1; }

install -d -o root -g root -m 755 /usr/local/lib/aiera-updater /var/lib/aiera-updater /etc/polkit-1/rules.d
install -o root -g root -m 644 /opt/aiera/source/scripts/aiera-update.js /usr/local/lib/aiera-updater/update.cjs
if [ ! -e /var/lib/aiera-updater/status.json ]; then
    printf '%s\n' '{"phase":"idle"}' > /var/lib/aiera-updater/status.json
    chmod 644 /var/lib/aiera-updater/status.json
fi
cat > /etc/systemd/system/aiera-update.service <<'EOF'
[Unit]
Description=Update only Aiera from shop-aiera
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=root
Environment=HOME=/root
ExecStart=/usr/bin/node /usr/local/lib/aiera-updater/update.cjs
TimeoutStartSec=20min
UMask=0077
EOF
cat > /etc/polkit-1/rules.d/49-aiera-updater.rules <<'EOF'
polkit.addRule(function(action, subject) {
    if (subject.user === 'shopbot-aiera' &&
        action.id === 'org.freedesktop.systemd1.manage-units' &&
        action.lookup('unit') === 'aiera-update.service' &&
        action.lookup('verb') === 'start') {
        return polkit.Result.YES;
    }
});
EOF
chmod 644 /etc/polkit-1/rules.d/49-aiera-updater.rules
systemctl daemon-reload
systemctl start polkit.service
echo 'Đã cài bộ cập nhật riêng. Chưa khởi động lại Aiera.'
echo 'Khi được phép áp dụng: thêm AIERA_CMS_UPDATE=1 vào /etc/shop-bot/aiera.env rồi restart riêng aiera.service.'
echo 'Không thêm token/khóa SSH vào CMS. Giữ khóa GitHub chỉ đọc /root/.ssh/aiera_github và quyền root-owned của bộ cập nhật.'

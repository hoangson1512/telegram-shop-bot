const config = require('../config');
const settings = require('./settingsService');
const db = require('../database');

const INTERVAL_MS = 6 * 60 * 60 * 1000;
const TESTED_MARKER = '[shop-bot-tested]';
// Đọc một lần khi tiến trình khởi động, tránh nhận nhầm mã mới trên đĩa là bản đang chạy.
const currentVersion = process.env.APP_VERSION || require('../../package.json').version;
const shop = process.env.RELEASE_SHOP || '';
const shopVersion = process.env.RELEASE_SHOP_VERSION || '0.0.0';
const repository = process.env.RELEASE_REPOSITORY || 'hoangson1512/telegram-shop-bot';
const token = () => process.env.RELEASE_GITHUB_TOKEN || '';
let fetchImpl = (...args) => fetch(...args);
let running = false;

function versionParts(version) {
    const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(version));
    if (!match) return null;
    const parts = match.slice(1).map(Number);
    return parts.every(Number.isSafeInteger) ? parts : null;
}

function compareVersions(first, second) {
    const a = versionParts(first), b = versionParts(second);
    if (!a || !b) return null;
    for (let index = 0; index < 3; index++) {
        if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
    }
    return 0;
}

function channelLabel(channel) {
    return { main: 'Bản chung', 'shop-pikapu': 'Riêng Pikapu', 'shop-aiera': 'Riêng Aiera' }[channel];
}

function releaseInfo(release) {
    const channel = release.target_commitish;
    if (channel !== 'main' && (!shop || channel !== shop)) return null;
    const tag = String(release.tag_name || '');
    let version = tag;
    if (channel !== 'main') {
        const prefix = channel + '-v';
        if (!tag.startsWith(prefix)) return null;
        version = tag.slice(prefix.length);
        if (!/^\d/.test(version)) return null;
    }
    if (!versionParts(version)) return null;
    return {
        channel, label: channelLabel(channel), version: version.replace(/^v/, ''),
        notes: String(release.body).replaceAll(TESTED_MARKER, '').trim().slice(0, 6000),
        url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(tag)}`,
    };
}

function sameScope() {
    return settings.get('release_repository', '') === repository && settings.get('release_shop', '') === shop;
}

function status() {
    const matches = sameScope();
    let releases = [];
    if (matches) {
        try {
            const saved = settings.get('release_catalog');
            if (saved === undefined) {
                const old = JSON.parse(settings.get('release_latest', 'null'));
                if (old) releases = [{ ...old, channel: 'main', label: 'Bản chung' }];
            } else {
                releases = JSON.parse(saved);
            }
            releases = releases.filter(release => release.channel === 'main' || (shop && release.channel === shop));
        } catch (error) { releases = []; }
    }
    const updates = releases.filter(release => compareVersions(release.version, release.channel === 'main' ? currentVersion : shopVersion) === 1);
    return {
        currentVersion, shop, shopVersion, repository, configured: !!token(), releases, updates,
        latest: updates[0] || releases[0] || null, available: updates.length > 0,
        lastChecked: matches ? Number(settings.get('release_checked_at', '0')) : 0,
        error: matches ? settings.get('release_error', '') : '',
        notifyError: matches ? settings.get('release_notify_error', '') : '',
    };
}

async function notifyOwners(bot, release) {
    const owners = require('./reportService').ownerIds();
    let failed = 0;
    for (const id of owners) {
        const key = 'release_notified:' + repository + ':' + release.channel + ':' + release.version + ':' + id;
        const oldKey = 'release_notified:' + repository + ':' + release.version + ':' + id;
        if (settings.get(key, '') || (release.channel === 'main' && settings.get(oldKey, ''))) continue;
        try {
            await bot.telegram.sendMessage(id,
                `📦 Có phiên bản mới ${release.version} · ${release.label}\n` +
                `Bản đang chạy của luồng này: ${release.channel === 'main' ? currentVersion : shopVersion}\n` +
                `Sơn đã đánh dấu bản phát hành này là đã kiểm thử.\n\n` +
                `${release.notes.slice(0, 2000)}\n\n${release.url}\n\n` +
                'Mở CMS → Cài đặt → Phiên bản và cập nhật để xem. Hệ thống chỉ thông báo, việc cập nhật do chủ shop quyết định.');
            settings.set(key, String(Date.now()));
        } catch (error) {
            failed++;
        }
    }
    return failed;
}

async function check(bot, { force = false } = {}) {
    if (running) return status();
    if (!token()) return status();
    const previous = status();
    if (!force && previous.lastChecked && Date.now() - previous.lastChecked < INTERVAL_MS) return previous;
    running = true;
    try {
        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error('invalid-repository');
        if (!versionParts(currentVersion)) throw new Error('invalid-current-version');
        if (shop && !['shop-pikapu', 'shop-aiera'].includes(shop)) throw new Error('invalid-shop');
        if (shop && !versionParts(shopVersion)) throw new Error('invalid-shop-version');
        const releases = [];
        // Theo trang tới hết dữ liệu, không bỏ sót bản đã kiểm thử nếu có nhiều bản nháp.
        for (let page = 1; ; page++) {
            const response = await fetchImpl(`https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`, {
                headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token(), 'X-GitHub-Api-Version': '2026-03-10' },
                redirect: 'error', signal: AbortSignal.timeout(15000),
            });
            if (!response.ok) throw new Error('github-' + response.status);
            const rows = await response.json();
            if (!Array.isArray(rows)) throw new Error('invalid-response');
            releases.push(...rows);
            if (rows.length < 100) break;
        }
        const eligible = releases.filter(release => release.draft === false && release.prerelease === false
            && Number.isFinite(Date.parse(release.published_at)) && String(release.body || '').includes(TESTED_MARKER))
            .map(releaseInfo).filter(Boolean);
        const latestByChannel = new Map();
        for (const release of eligible) {
            const previous = latestByChannel.get(release.channel);
            if (!previous || compareVersions(release.version, previous.version) === 1) latestByChannel.set(release.channel, release);
        }
        const catalog = ['main', shop].filter(Boolean).map(channel => latestByChannel.get(channel)).filter(Boolean);
        db.transaction(() => {
            settings.set('release_repository', repository);
            settings.set('release_shop', shop);
            settings.set('release_catalog', JSON.stringify(catalog));
            settings.set('release_latest', JSON.stringify(catalog[0] || null));
            settings.set('release_checked_at', String(Date.now()));
            settings.set('release_error', '');
        })();
        let failed = 0;
        for (const release of status().updates) failed += await notifyOwners(bot, release);
        settings.set('release_notify_error', failed ? `Chưa gửi được ${failed} thông báo Telegram cho chủ shop. Kiểm tra Start bot và quyền nhận tin; hệ thống sẽ thử lại ở lần kiểm tra sau.` : '');
    } catch (error) {
        const errors = {
            'invalid-repository': 'Tên repo kiểm tra phiên bản chưa hợp lệ.',
            'invalid-current-version': 'Phiên bản đang chạy cần có dạng 1.2.3.',
            'invalid-shop': 'RELEASE_SHOP cần là shop-pikapu hoặc shop-aiera.',
            'invalid-shop-version': 'RELEASE_SHOP_VERSION cần có dạng 1.2.3.',
            'github-401': 'Token GitHub không hợp lệ hoặc đã hết hạn.',
            'github-403': 'GitHub từ chối truy cập hoặc đang giới hạn yêu cầu.',
            'github-404': 'Không đọc được repo. Kiểm tra token chỉ đọc và tên repo riêng tư.',
        };
        if (!sameScope()) {
            settings.set('release_latest', 'null');
            settings.set('release_catalog', '[]');
            settings.set('release_notify_error', '');
        }
        settings.set('release_repository', repository);
        settings.set('release_shop', shop);
        settings.set('release_checked_at', String(Date.now()));
        settings.set('release_error', errors[error.message] || 'Chưa kiểm tra được phiên bản mới. Hệ thống sẽ thử lại sau.');
    } finally {
        running = false;
    }
    return status();
}

function start(bot) {
    if (!token()) {
        console.log('📦 Thông báo phiên bản chưa bật: cần RELEASE_GITHUB_TOKEN chỉ đọc repo.');
        return;
    }
    const run = () => check(bot).catch(() => console.error('📦 Chưa kiểm tra được phiên bản mới.'));
    setTimeout(run, 30000).unref();
    setInterval(run, INTERVAL_MS).unref();
}

module.exports = { status, check, start, compareVersions, TESTED_MARKER, setFetch: implementation => { fetchImpl = implementation; } };

const config = require('../config');
const settings = require('./settingsService');
const db = require('../database');

const INTERVAL_MS = 6 * 60 * 60 * 1000;
const TESTED_MARKER = '[shop-bot-tested]';
// Đọc một lần khi tiến trình khởi động, tránh nhận nhầm mã mới trên đĩa là bản đang chạy.
const currentVersion = process.env.APP_VERSION || require('../../package.json').version;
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

function status() {
    const sameRepository = settings.get('release_repository', '') === repository;
    let latest = null;
    if (sameRepository) {
        try { latest = JSON.parse(settings.get('release_latest', 'null')); } catch (error) { /* kiểm tra lại khi dữ liệu cache hỏng */ }
    }
    return {
        currentVersion, repository, configured: !!token(), latest,
        available: !!latest && compareVersions(latest.version, currentVersion) === 1,
        lastChecked: sameRepository ? Number(settings.get('release_checked_at', '0')) : 0,
        error: sameRepository ? settings.get('release_error', '') : '',
        notifyError: sameRepository ? settings.get('release_notify_error', '') : '',
    };
}

async function notifyOwners(bot, release) {
    const owners = require('./reportService').ownerIds();
    let failed = 0;
    for (const id of owners) {
        const key = 'release_notified:' + repository + ':' + release.version + ':' + id;
        if (settings.get(key, '')) continue;
        try {
            await bot.telegram.sendMessage(id,
                `📦 Có phiên bản mới ${release.version}\n` +
                `Bản đang chạy: ${currentVersion}\n` +
                `Sơn đã đánh dấu bản phát hành này là đã kiểm thử.\n\n` +
                `${release.notes.slice(0, 2000)}\n\n${release.url}\n\n` +
                'Mở CMS → Cài đặt → Phiên bản và cập nhật để xem. Hệ thống chỉ thông báo, việc cập nhật do chủ shop quyết định.');
            settings.set(key, String(Date.now()));
        } catch (error) {
            failed++;
        }
    }
    settings.set('release_notify_error', failed ? `Chưa gửi được Telegram tới ${failed} chủ shop. Kiểm tra Start bot và quyền nhận tin; hệ thống sẽ thử lại ở lần kiểm tra sau.` : '');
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
        const eligible = releases.filter(release => release.draft === false && release.prerelease === false && release.target_commitish === 'main'
            && Number.isFinite(Date.parse(release.published_at)) && versionParts(release.tag_name)
            && String(release.body || '').includes(TESTED_MARKER));
        eligible.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
        const release = eligible[0];
        const latest = release ? {
            version: release.tag_name.replace(/^v/, ''),
            notes: String(release.body).replaceAll(TESTED_MARKER, '').trim().slice(0, 6000),
            url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(release.tag_name)}`,
        } : null;
        db.transaction(() => {
            settings.set('release_repository', repository);
            settings.set('release_latest', JSON.stringify(latest));
            settings.set('release_checked_at', String(Date.now()));
            settings.set('release_error', '');
        })();
        if (latest && compareVersions(latest.version, currentVersion) === 1) await notifyOwners(bot, latest);
        else settings.set('release_notify_error', '');
    } catch (error) {
        const errors = {
            'invalid-repository': 'Tên repo kiểm tra phiên bản chưa hợp lệ.',
            'invalid-current-version': 'Phiên bản đang chạy cần có dạng 1.2.3.',
            'github-401': 'Token GitHub không hợp lệ hoặc đã hết hạn.',
            'github-403': 'GitHub từ chối truy cập hoặc đang giới hạn yêu cầu.',
            'github-404': 'Không đọc được repo. Kiểm tra token chỉ đọc và tên repo riêng tư.',
        };
        if (settings.get('release_repository', '') !== repository) settings.set('release_latest', 'null');
        settings.set('release_repository', repository);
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

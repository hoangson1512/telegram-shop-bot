/**
 * Đăng ký các trang của CMS (chạy sau requireAuth + csrfProtect).
 */
module.exports.register = function register(app, deps) {
    require('./dashboard')(app, deps);
    require('./categories')(app, deps);
    require('./stock')(app, deps);
    require('./products')(app, deps);
    require('./customers')(app, deps);
    require('./orders')(app, deps);
    require('./warranty')(app, deps);
    require('./transactions')(app, deps);
    require('./profit')(app, deps);
    require('./suppliers')(app, deps);
    require('./usdt')(app, deps);
    require('./botMenu')(app, deps);
    require('./botTest')(app, deps);
    require('./staff')(app, deps);
    require('./settings')(app, deps);
    require('./paymentConfig')(app, deps);
    require('./botOptions')(app, deps);
    require('../confirmIdentity').registerConfirmCode(app, deps); // mã xác nhận thao tác qua Telegram
};

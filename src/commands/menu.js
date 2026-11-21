const userService = require('../services/userService');

module.exports = (bot) => {
    // /menu: mở menu chính (lời chào + số dư + nút bấm)
    bot.command('menu', (ctx) => {
        const user = userService.findOrCreate(ctx.from);
        return require('./home').sendHome(ctx, user);
    });
};

const storage = require("../helpers/globaldata.js");
storage.init("bot");
const getimages = require("../modules/getimagebyname.js");
const tasker = require("./requestqueue.js");
const { Bot, InputFile } = require("grammy");
const { telegram } = require("../cfg.json");
const fs = require('fs');

const botToken = telegram.token;
const bot = new Bot(botToken);
storage.set("bot", bot);

const commandscache = {};
const commandfunccache = {};

async function sendSchedule(ctx, userID, value, dirname) {
    if (tasker.userHasBan(userID)) {
        try { await ctx.reply("⏳ Предыдущий запрос ещё обрабатывается, подождите немного."); } catch (e) { }
        return;
    }

    const message = await ctx.reply(`Обрабатываем ваш запрос... (Расписание ${value})`);
    tasker.add({
        ctx: ctx, userid: userID, addbantime: 1,
        func: async () => {
            try {
                const images = await getimages(value, dirname);
                if (!images || !images.length) {
                    throw new Error(`Расписание не найдено: ${value}`);
                }
                const mediaGroup = images.map((fileName) => ({ type: 'photo', media: new InputFile(fileName) }));
                mediaGroup[mediaGroup.length - 1].caption = `Расписание для ${value}`;
                await ctx.replyWithMediaGroup(mediaGroup);
            } finally {
                try { await ctx.api.deleteMessage(ctx.chat.id, message.message_id); } catch (e) { }
            }
        }
    });
}

function registerCommands() {
    const commands = [];
    const commandFiles = fs.readdirSync(__dirname + '/commands').filter(file => file.endsWith('.js'));
    for (const file of commandFiles) {
        const commandName = file.split('.')[0];
        const commandData = require(`./commands/${file}`);
        commandscache[commandName] = commandData;
        if (!commandData.hide) {
            commands.push({ command: commandName, description: commandData.desc });
        }
        bot.command(commandName, async (ctx) => {
            try {
                await commandData.callback(ctx);
            } catch (error) {
                console.error(`Ошибка в команде ${commandName}:`, error);
            }
        });
    }

    const commandFuncFiles = fs.readdirSync(__dirname + '/commands_func').filter(file => file.endsWith('.js'));
    for (const file of commandFuncFiles) {
        const func_id = file.split('.')[0];
        const func_data = require(`./commands_func/${file}`);
        commandfunccache[func_id] = func_data;
    }

    bot.on("callback_query:data", async (ctx) => {
        // Обязательно гасим "крутилку" на кнопке, иначе клиент считает,
        // что бот не ответил.
        try { await ctx.answerCallbackQuery(); } catch (e) { }

        if (storage.get("telegram_stop")) {
            await ctx.reply(`Генерируем данные! Ваш запрос не может быть обработан!\n\nПопробуйте снова через 30 секунд.`);
            return;
        }
        const data = ctx.callbackQuery.data;
        var userID = ctx.callbackQuery.from.id;
        console.log("requestfrom:", userID, data);

        if (data.startsWith('groups:')) {
            await sendSchedule(ctx, userID, data.slice('groups:'.length), "/groups");
        }

        if (data.startsWith('peoples:')) {
            await sendSchedule(ctx, userID, data.slice('peoples:'.length), "/people");
        }

        if (data.startsWith('rooms:')) {
            await sendSchedule(ctx, userID, data.slice('rooms:'.length), "/rooms");
        }

        if (data.startsWith('func:')) {
            const args = data.split(':');
            if (!commandfunccache[args[1]]) return;
            const argumentsArray = args.slice(1);
            try {
                await commandfunccache[args[1]].func(ctx, ...argumentsArray);
            } catch (error) {
                console.error("Ошибка в func:", error);
                try { await ctx.reply("Не удалось выполнить действие. Попробуйте позже."); } catch (e) { }
            }
        }

        if (data.startsWith('redirect:')) {
            const command = data.split(':')[1];
            if (!commandscache[command]) return;
            try {
                await commandscache[command].callback(ctx);
            } catch (error) {
                console.error("Ошибка в redirect callback:", error);
            }
            try {
                if (ctx) await ctx.deleteMessage();
            } catch (error) {
                console.log("Не удалось удалить сообщение при redirect (это нормально):", error.message);
            }
        }
    });

    bot.api.setMyCommands(commands).catch((error) => {
        console.error("Не удалось установить меню команд:", error);
    });

    bot.on("message", async (ctx) => {
        try {
            await ctx.deleteMessage();
        } catch (error) {
            // Игнорируем ошибки удаления
        }
    });
}

function startBot() {
    registerCommands();
    bot.catch((err) => {
        console.error("Global bot error:", err);
    });
    bot.start({
        onStart: (info) => console.log(`Бот запущен: @${info.username}`)
    }).catch((error) => {
        console.error("Ошибка запуска бота (polling):", error);
    });
}

startBot();
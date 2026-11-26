const {telegram} = require("../../cfg.json")
const storage = require("../../helpers/globaldata.js")

const db = require("../../database/db.js")
const getuserid = require("../helpers/getuserid.js")


module.exports = {

    func:async (ctx,cmd,arg,data)=>{
      
        const userid = getuserid(ctx)
        await db.createUser(userid)
        var subs = await db.getUserSubScribes(userid)
        subs = subs && subs.subscribes ? JSON.parse(subs.subscribes) : {}

        const buttons = []
        buttons.push(                    [
            { text: 'Назад', callback_data: 'redirect:automatization' },
        ])

        if(arg==="unsub"){
            delete subs[data]
           // console.log(userid,subs)
            db.setUserSubScribe(userid,JSON.stringify(subs))
            await ctx.reply("Подписка отменена", {
              reply_markup: {
                inline_keyboard: buttons,
              },
            });
            await ctx.deleteMessage()
            return 
        }
       // func:automatization:
        // Новый формат: data — индекс в списке. Старый (имя) тоже поддерживаем.
        const list = storage.get(arg) || []
        const parsedIndex = Number(data)
        const value = Number.isInteger(parsedIndex) && list[parsedIndex] !== undefined
            ? list[parsedIndex]
            : data

        subs[arg] = value
        db.setUserSubScribe(userid,JSON.stringify(subs))
        await ctx.reply("Вы подписались на "+value, {
          reply_markup: {
            inline_keyboard: buttons,
          },
        });
        await ctx.deleteMessage()
    },
}
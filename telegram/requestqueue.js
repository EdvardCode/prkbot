// to fix single thread pupperteer generation
class queue {
    constructor(){
        this.queue = []
        this.idle = true
        this.bannedusers = {}
        this.timers = {}
    }

    add(task){
       // console.log("add task ",task)
        if(task.userid){
            //if(this.userHasBan(task.userid)){ // Это должно быть перед .add дабы можно было нескеолько задач закинуть
            //    return false
            //}
            clearTimeout(this.timers[task.userid])
            this.timers[task.userid] = setTimeout(() => {this.userUnBan(task.userid)}, 10000);// if task manager died we unbanned user later
            this.userBan(task.userid)
        }
        this.queue.push(task)
        this.#startworker()
        return true
    }
    #get(){
        return this.queue.shift()
    }
    #count(task){
        return this.queue.length
    }
    #startworker(){
        if(!this.idle) return
        this.idle = false
        this.#worker()
    }
    async #worker(){
        if(this.#count() <= 0){
            this.idle = true
            return
        }

        const task = this.#get()
        const timeout = task.timeout || 120000
        let timeoutTimer

        try {
            // Зависшая задача не должна блокировать очередь навсегда
            await Promise.race([
                Promise.resolve().then(() => task.func()),
                new Promise((resolve, reject) => {
                    timeoutTimer = setTimeout(() => reject(new Error("TASK_TIMEOUT")), timeout)
                })
            ])
        } catch (error) {
            if (error && error.message === "TASK_TIMEOUT") {
                console.error(`Задача не выполнена за ${timeout} мс и была пропущена`)
            } else {
                console.error("Ошибка выполнения задачи:", error)
            }
            if (task.ctx) {
                try {
                    await task.ctx.reply("Не удалось обработать ваш запрос. Попробуйте позже.")
                } catch (e) { }
            }
        } finally {
            clearTimeout(timeoutTimer)
            if(task.userid){
                if(this.userHasBan(task.userid)){
                    clearTimeout(this.timers[task.userid])
                    if (task.addbantime){
                        this.timers[task.userid] = setTimeout(() => {this.userUnBan(task.userid)}, task.addbantime*1000);
                    }else{
                        this.userUnBan(task.userid)
                    }
                }
            }
        }

        this.#worker()
    }

    userUnBan(id){
        this.bannedusers[id] = null
    }
    userBan(id){
        this.bannedusers[id] = true
    }
    userHasBan(id){
        return this.bannedusers[id]
    }

}
const tasker = new queue()
module.exports = tasker
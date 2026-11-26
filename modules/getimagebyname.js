const fs = require("fs")
const path = require('path');
const { safeName } = require("../helpers/safepath.js")
const excel2html = require("./exceltohtml.js")
const html2image = require("./htmltoimage.js")

const tempdir = "./files/temp"

const byFileNameNumber = (a, b) => {
    const diff = parseInt(a, 10) - parseInt(b, 10)
    if (!isNaN(diff) && diff !== 0) return diff
    return a.localeCompare(b)
}

// Возвращает список путей к изображениям расписания.
// ВАЖНО: всегда либо resolve, либо reject — зависших промисов быть не должно,
// иначе очередь запросов бота встаёт навсегда.
const telegramRequest = async (name, dirname = "") => {
    // Имя папки должно совпадать с тем, что создаёт exceleditor (см. helpers/safepath.js)
    const folder = safeName(name)
    const path2element = tempdir + dirname + "/" + folder

    if (!fs.existsSync(path2element)) {
        throw new Error(`Папка с расписанием не найдена: ${path2element}`)
    }

    const files = await fs.promises.readdir(path2element)
    const jpegfiles = files
        .filter(file => path.extname(file) === ".jpeg")
        .sort(byFileNameNumber)
    const xlsxfiles = files
        .filter(file => path.extname(file) === ".xlsx")
        .sort(byFileNameNumber)

    if (jpegfiles.length >= 3) {
        return jpegfiles.map(fileName => tempdir + `${dirname}/${folder}/` + fileName)
    }

    if (!xlsxfiles.length) {
        throw new Error(`В папке нет файлов расписания (.xlsx): ${path2element}`)
    }

    const images = []
    for (let index = 0; index < xlsxfiles.length; index++) {
        const file = xlsxfiles[index]
        const imageName = (index + 1) + ".jpeg"
        const path2html = await excel2html(path2element + "/" + file, path2element + "/" + (index + 1) + ".html")
        await html2image(path2html, path2element + "/" + imageName)
        images.push(imageName)
    }

    return images.map(fileName => tempdir + `${dirname}/${folder}/` + fileName)
}

module.exports = telegramRequest

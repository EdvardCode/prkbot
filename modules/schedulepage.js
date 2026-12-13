const cheerio = require('cheerio')

// ---------------------------------------------------------------------------
// Превращает «сырую» HTML-таблицу, которую отдаёт xlsx2html,
// в аккуратную страницу расписания в едином стиле со страницей
// «Свободные кабинеты» (files/rooms.html): белый лист со скруглением,
// шапка с акцентной полосой, бейджи кабинетов, а не голая xlsx-таблица.
// ---------------------------------------------------------------------------

const escapeHtml = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const normalizeText = (value) => String(value == null ? '' : value)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// Цвет заливки из Excel используем, только если он не белый/почти белый.
const usefulColor = (value) => {
    if (!value) return null
    const match = String(value).match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
    if (!match) return null
    let hex = match[1]
    if (hex.length === 3) hex = hex.split('').map(ch => ch + ch).join('')
    if (hex.length === 8) hex = hex.slice(0, 6)
    const r = parseInt(hex.slice(0, 2), 16)
    const g = parseInt(hex.slice(2, 4), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    if (r > 244 && g > 244 && b > 244) return null
    return '#' + hex
}

// Разворачиваем rowspan/colspan в прямоугольную матрицу ячеек.
const parseTableMatrix = (sourceHtml) => {
    const $ = cheerio.load(sourceHtml)
    const $table = $('table').first()
    if (!$table.length) return null

    const matrix = []
    $table.find('tr').toArray().forEach((tr, rowIndex) => {
        if (!matrix[rowIndex]) matrix[rowIndex] = []
        let columnIndex = 0
        $(tr).children('td,th').each((_, td) => {
            const $td = $(td)
            while (matrix[rowIndex][columnIndex]) columnIndex++
            const colspan = Math.max(1, parseInt($td.attr('colspan') || '1', 10) || 1)
            const rowspan = Math.max(1, parseInt($td.attr('rowspan') || '1', 10) || 1)
            const text = normalizeText($td.text())
            const style = $td.attr('style') || ''
            const background = (style.match(/background-color:\s*(#[0-9a-fA-F]{3,8})/i) || [])[1] || null
            for (let dr = 0; dr < rowspan; dr++) {
                for (let dc = 0; dc < colspan; dc++) {
                    if (!matrix[rowIndex + dr]) matrix[rowIndex + dr] = []
                    matrix[rowIndex + dr][columnIndex + dc] = {
                        text,
                        background,
                        first: dr === 0 && dc === 0,
                    }
                }
            }
            columnIndex += colspan
        })
    })
    return matrix
}

// Извлекаем заголовок (группа/ФИО) и дни с парами.
// Поддерживаем две формы таблиц:
//   1) groups: R0=«Группа | ССА-..», R1=«Классный руководитель | ФИО», затем шапка.
//   2) people/rooms: сразу шапка «дата/№ пары/...», дисциплина в 2 блоках колонок.
const extractSchedule = (matrix) => {
    // Заголовок (R0) и куратор (R1) — только в таблицах групп.
    const firstRow = matrix[0] || []
    const hasGroupHeader = firstRow[0] && firstRow[0].text && !/^дата$/i.test(firstRow[0].text)

    let title = ''
    let subject = ''
    let curatorLabel = ''
    let curator = ''

    if (hasGroupHeader) {
        title = firstRow[0] ? firstRow[0].text : ''
        for (let col = 1; col < firstRow.length; col++) {
            const cell = firstRow[col]
            if (cell && cell.first && cell.text) { subject = cell.text; break }
        }
        if (matrix[1]) {
            curatorLabel = matrix[1][0] ? matrix[1][0].text : ''
            for (let col = 1; col < matrix[1].length; col++) {
                const cell = matrix[1][col]
                if (cell && cell.first && cell.text) { curator = cell.text; break }
            }
        }
    }

    // Определяем, сколько блоков «Дисциплина/Каб.» есть в таблице.
    // Обычно 1 (группы) или 2 (преподаватели/кабинеты).
    // Ищем строку шапки с «Дисциплина», но если её нет (файл начинается
    // сразу с дня) — блоки определяем по умолчанию.
    let headerRow = -1
    for (let row = 0; row < matrix.length; row++) {
        const cell = matrix[row] && matrix[row][0]
        if (cell && cell.text && /^дата$/i.test(cell.text)) { headerRow = row; break }
    }
    const headerCells = headerRow >= 0 ? (matrix[headerRow] || []) : []
    const blocks = []
    for (let col = 3; col < headerCells.length; col++) {
        const cell = headerCells[col]
        if (!cell || !cell.text) continue
        if (/^Дисциплина/i.test(cell.text)) {
            // следом идёт колонка «Каб.»
            blocks.push({ disc: col, room: col + 1 })
        }
    }
    if (!blocks.length) blocks.push({ disc: 3, room: 4 })

    // Идём по ВСЕМ строкам с 0-й: в файлах 2.xlsx/3.xlsx нет строки-шапки,
    // они сразу начинаются с дня, и жёсткий dataStart «съедал» первый день.
    const days = []
    let current = null

    for (let row = 0; row < matrix.length; row++) {
        const rowCells = matrix[row] || []
        const colA = rowCells[0]
        const colB = rowCells[1]

        // Новая дата — ячейка в колонке A (день + дата) с большим rowspan.
        if (colA && colA.first && colA.text && /\d{2}\.\d{2}\.\d{4}/.test(colA.text)) {
            const match = colA.text.match(/^(.*?)\s*(\d{2}\.\d{2}\.\d{4})$/)
            const weekday = match ? match[1].trim() : colA.text
            const date = match ? match[2] : ''
            current = { weekday, date, lessons: [] }
            days.push(current)
        }

        if (!current) continue
        if (!colB || !colB.first || !/^\d+$/.test(colB.text)) continue

        const number = colB.text
        const timeCell = rowCells[2]
        const time = timeCell ? timeCell.text : ''

        // Для каждого блока «дисциплина/кабинет» берём пару.
        blocks.forEach(block => {
            const discCell = rowCells[block.disc]
            const roomCell = rowCells[block.room]
            const discipline = discCell ? discCell.text : ''
            const room = roomCell ? roomCell.text : ''
            // Подпись под дисциплиной: в группах — преподаватель, в people/rooms — группа.
            const subCell = matrix[row + 1] ? matrix[row + 1][block.disc] : null
            const sub = subCell && subCell.first ? subCell.text : ''

            const mark = usefulColor(discCell && discCell.background)
                || usefulColor(roomCell && roomCell.background)

            // Пустые пары НЕ отбрасываем: они должны отображаться как пустое место,
            // чтобы расписание было полным (как в исходной версии).
            current.lessons.push({ number, time, discipline, sub, room, mark })
        })
    }

    return { title, subject, curatorLabel, curator, days }
}

const renderDay = (day) => {
    const lessons = day.lessons
    let rowsHtml
    if (!lessons.length) {
        rowsHtml = '<tr class="empty-row"><td colspan="4">Занятий нет</td></tr>'
    } else {
        rowsHtml = lessons.map(lesson => {
            const isEmpty = !lesson.discipline && !lesson.room && !lesson.sub
            const markStyle = lesson.mark ? ` style="--mark:${lesson.mark}"` : ''
            const markClass = lesson.mark ? ' is-marked' : ''
            const emptyClass = isEmpty ? ' is-empty' : ''
            const subHtml = lesson.sub
                ? `<div class="teacher" title="${escapeHtml(lesson.sub)}">${escapeHtml(lesson.sub)}</div>`
                : ''
            const timeHtml = lesson.time
                ? `<span class="time">${escapeHtml(lesson.time)}</span>`
                : ''
            const discHtml = lesson.discipline
                ? `<div class="disc-name" title="${escapeHtml(lesson.discipline)}">${escapeHtml(lesson.discipline)}</div>`
                : ''
            return `<tr class="lesson-row${markClass}${emptyClass}"${markStyle}>`
                + `<td class="num">${escapeHtml(lesson.number)}</td>`
                + '<td class="disc">'
                + discHtml
                + subHtml
                + '</td>'
                + `<td class="time-cell">${timeHtml}</td>`
                + `<td class="room-cell">${lesson.room ? `<span class="room">${escapeHtml(lesson.room)}</span>` : ''}</td>`
                + '</tr>'
        }).join('')
    }

    return `<section class="day">`
        + '<div class="day-head">'
        + `<span class="day-name">${escapeHtml(day.weekday)}</span>`
        + (day.date ? `<span class="day-date">${escapeHtml(day.date)}</span>` : '')
        + '</div>'
        + '<table class="day-table">'
        + '<colgroup><col class="c-num"><col class="c-disc"><col class="c-time"><col class="c-room"></colgroup>'
        + '<thead><tr><th>№</th><th>Дисциплина / Преподаватель</th><th>Время</th><th>Каб.</th></tr></thead>'
        + `<tbody>${rowsHtml}</tbody>`
        + '</table>'
        + '</section>'
}

// Оборачиваем таблицу в единый дизайн.
// meta: { title, eyebrow } — можно передать осмысленный заголовок извне
// (например, имя кабинета или преподавателя, для которых в xlsx нет шапки).
const renderPage = (schedule, meta = {}) => {
    const daysHtml = schedule.days.map(renderDay).join('')
    const titleText = meta.title || schedule.subject || schedule.title || 'Расписание'
    const eyebrow = meta.eyebrow || schedule.title || 'Расписание занятий'
    const curatorHtml = schedule.curator
        ? `<p class="subtitle">${escapeHtml(schedule.curatorLabel || 'Классный руководитель')}: <b>${escapeHtml(schedule.curator)}</b></p>`
        : ''

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(titleText)}</title>
<style>
    * { box-sizing: border-box; }

    html, body { margin: 0; padding: 0; background: #edf1f6; }

    body {
        padding: 30px 26px 34px;
        font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
        color: #1e293b;
        -webkit-font-smoothing: antialiased;
    }

    .page {
        max-width: 980px;
        margin: 0 auto;
        background: #ffffff;
        border-radius: 16px;
        overflow: hidden;
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.09), 0 2px 6px rgba(15, 23, 42, 0.05);
    }

    .page-header {
        position: relative;
        padding: 30px 34px 24px;
        background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
        border-bottom: 1px solid #e6ebf2;
    }

    .page-header::before {
        content: "";
        position: absolute;
        top: 0; left: 0; right: 0;
        height: 4px;
        background: linear-gradient(90deg, #2563eb 0%, #60a5fa 100%);
    }

    .eyebrow {
        margin: 0 0 10px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.16em;
        text-transform: uppercase;
        color: #64748b;
    }

    h1 {
        margin: 0;
        font-size: 30px;
        line-height: 1.15;
        font-weight: 700;
        letter-spacing: -0.015em;
        color: #0f172a;
    }

    .subtitle {
        margin: 9px 0 0;
        font-size: 14px;
        color: #64748b;
    }
    .subtitle b { color: #334155; font-weight: 600; }

    .content { padding: 8px 34px 30px; }

    .day { margin-top: 22px; }
    .day:first-child { margin-top: 6px; }

    .day-head {
        display: flex;
        align-items: baseline;
        gap: 12px;
        padding: 0 2px 10px;
        border-bottom: 2px solid #e6ebf2;
        margin-bottom: 2px;
    }

    .day-name {
        font-size: 18px;
        font-weight: 700;
        color: #0f172a;
    }

    .day-date {
        font-size: 13px;
        color: #64748b;
        font-variant-numeric: tabular-nums;
    }

    .day-table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
    }

    col.c-num { width: 44px; }
    col.c-disc { width: auto; }
    col.c-time { width: 128px; }
    col.c-room { width: 96px; }

    .day-table thead th {
        padding: 10px 12px 8px;
        text-align: left;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.09em;
        text-transform: uppercase;
        color: #94a3b8;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fafc;
    }
    .day-table thead th:first-child { text-align: center; }
    .day-table thead th:nth-child(3) { text-align: center; }
    .day-table thead th:last-child { text-align: center; }

    .day-table tbody td {
        padding: 11px 12px;
        border-bottom: 1px solid #edf1f6;
        vertical-align: middle;
    }

    .day-table tbody tr:last-child td { border-bottom: none; }
    .day-table tbody tr:nth-child(even) { background: #fbfcfe; }

    tr.lesson-row.is-marked { box-shadow: inset 3px 0 0 var(--mark); }

    td.num {
        text-align: center;
        font-size: 15px;
        font-weight: 700;
        color: #0f172a;
        font-variant-numeric: tabular-nums;
    }

    .disc-name {
        font-size: 15px;
        line-height: 1.25;
        font-weight: 600;
        color: #1e293b;
    }

    .teacher {
        margin-top: 2px;
        font-size: 12.5px;
        color: #64748b;
    }

    tr.lesson-row.is-empty td {
        color: #cbd5e1;
    }
    tr.lesson-row.is-empty td.num {
        color: #cbd5e1;
    }

    .muted { color: #cbd5e1; font-weight: 400; }

    td.time-cell { white-space: nowrap; }
    .time {
        font-size: 13.5px;
        color: #475569;
        font-variant-numeric: tabular-nums;
    }

    td.room-cell { text-align: center; }
    .room {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 52px;
        padding: 5px 11px;
        border: 1px solid #dbe3ec;
        border-radius: 8px;
        background: #f8fafc;
        color: #1e293b;
        font-size: 13.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
        white-space: nowrap;
    }

    tr.lesson-row.is-marked .room {
        background: var(--mark);
        border-color: transparent;
    }

    .empty-row td {
        text-align: center;
        color: #94a3b8;
        font-size: 14px;
        padding: 16px;
    }
</style>
</head>
<body>
    <div class="page">
        <header class="page-header">
            <p class="eyebrow">${escapeHtml(eyebrow)}</p>
            <h1>${escapeHtml(titleText)}</h1>
            ${curatorHtml}
        </header>
        <main class="content">
            ${daysHtml || '<div class="empty-row">Нет данных</div>'}
        </main>
    </div>
</body>
</html>`
}

// Главная функция: на вход HTML-строка от xlsx2html, на выход — стилизованная страница.
// meta: { title, eyebrow } — необязательный заголовок (для кабинетов/преподавателей).
module.exports.renderSchedulePage = (sourceHtml, meta = {}) => {
    if (!sourceHtml || typeof sourceHtml !== 'string') return sourceHtml

    let matrix
    try {
        matrix = parseTableMatrix(sourceHtml)
    } catch (error) {
        console.error('Не удалось разобрать таблицу расписания:', error)
        return sourceHtml
    }

    if (!matrix || !matrix.length) return sourceHtml

    const schedule = extractSchedule(matrix)
    if (!schedule.days.length) {
        // Если структуру распознать не удалось — оставляем исходную таблицу,
        // чтобы не показать пустую страницу.
        return sourceHtml
    }

    return renderPage(schedule, meta)
}

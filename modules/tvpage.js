const cheerio = require('cheerio')

// Каждому курсу — свой акцентный цвет, чтобы страницы 26/25/24/23/22
// визуально не сливались при автопереключении.
const ACCENTS = {
    '26': { color: '#2563eb', soft: '#dbeafe' },
    '25': { color: '#0f9d8a', soft: '#d1fae5' },
    '24': { color: '#7c3aed', soft: '#ede9fe' },
    '23': { color: '#d97706', soft: '#fef3c7' },
    '22': { color: '#db2777', soft: '#fce7f3' },
}
const DEFAULT_ACCENT = { color: '#2563eb', soft: '#dbeafe' }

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

// В расписании время встречается и как "08:30-09:30", и как "8.30-10.00".
// Приводим к одному виду: "08:30".
const normalizeTime = (value) => {
    const first = String(value == null ? '' : value).split(/[-–—]/)[0].trim()
    const match = first.match(/^(\d{1,2})[.:](\d{2})$/)
    if (!match) return first
    return match[1].padStart(2, '0') + ':' + match[2]
}

// Цвет заливки из Excel используем только если это не белый/почти белый фон.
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

// Разворачивает rowspan/colspan в прямоугольную матрицу,
// чтобы дальше читать данные по стабильным индексам строк/колонок.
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

// В объединённых ячейках xlsx2html иногда повторяет текст дисциплины
// в колонках преподавателя и кабинета. Такие дубликаты не показываем.
const cleanupDuplicate = (value, reference) => {
    if (!value) return ''
    const clean = (text) => String(text).toLowerCase().replace(/[^0-9a-zа-яё]/gi, '')
    const current = clean(value)
    const original = clean(reference)
    if (!current || !original) return value
    if (current === original) return ''
    const prefixLength = 8
    if (current.length >= prefixLength && original.length >= prefixLength) {
        if (current.startsWith(original.slice(0, prefixLength)) || original.startsWith(current.slice(0, prefixLength))) {
            return ''
        }
    }
    return value
}

const extractSchedule = (matrix) => {
    const groupRow = matrix[1] || []
    const teacherRow = matrix[2] || []

    const groups = []
    for (let column = 3; column < groupRow.length; column++) {
        const cell = groupRow[column]
        if (!cell || !cell.first || !cell.text) continue

        // Названия групп повторяются из-за colspan — берём только первую ячейку.
        if (groups.some(group => group.name === cell.text)) continue

        groups.push({
            column,
            name: cell.text,
            teacher: teacherRow[column] ? teacherRow[column].text : '',
        })
    }

    // Заголовок курса — ячейка, которая накрывает колонки групп
    // (например, "I курс (на базе 9 классов)"). Не берём соседнюю
    // ячейку "на базе 11 классов", если она есть справа.
    let courseTitle = ''
    if (groups.length) {
        const titleCell = matrix[0] && matrix[0][groups[0].column]
        if (titleCell && titleCell.text) courseTitle = titleCell.text
    }
    if (!courseTitle) {
        ;(matrix[0] || []).forEach(cell => {
            if (cell && cell.text && cell.text.length > courseTitle.length) courseTitle = cell.text
        })
    }

    let course = ''
    for (const group of groups) {
        const match = group.name.match(/-(\d{2})(?:-|$)/)
        if (match) {
            course = match[1]
            break
        }
    }

    let dataStart = -1
    let dateText = ''
    for (let row = 3; row < matrix.length; row++) {
        const cell = matrix[row] && matrix[row][0]
        if (cell && cell.text && /\d{2}\.\d{2}\.\d{4}/.test(cell.text)) {
            dataStart = row
            dateText = cell.text
            break
        }
    }
    if (dataStart === -1) dataStart = 4

    let weekday = dateText
    let date = ''
    const dateMatch = dateText.match(/^(.*?)\s+(\d{2}\.\d{2}\.\d{4})$/)
    if (dateMatch) {
        weekday = dateMatch[1].trim()
        date = dateMatch[2]
    }

    const lessonRows = []
    for (let row = dataStart; row < matrix.length; row++) {
        const cell = matrix[row] && matrix[row][1]
        if (cell && cell.first && /^\d+$/.test(cell.text)) lessonRows.push(row)
    }

    const groupData = groups.map(group => {
        const lessons = []

        for (const row of lessonRows) {
            const disciplineCell = matrix[row] ? matrix[row][group.column] : null
            const roomCell = matrix[row] ? matrix[row][group.column + 1] : null
            const teacherCell = matrix[row + 1] ? matrix[row + 1][group.column] : null

            const discipline = disciplineCell ? disciplineCell.text : ''
            let room = roomCell ? roomCell.text : ''
            if (!discipline && !room) continue

            let teacher = teacherCell ? teacherCell.text : ''
            teacher = cleanupDuplicate(teacher, discipline)
            room = cleanupDuplicate(room, discipline)

            const timeCell = matrix[row] ? matrix[row][2] : null
            const numberCell = matrix[row] ? matrix[row][1] : null
            const time = timeCell ? normalizeTime(timeCell.text) : ''

            const mark = usefulColor(disciplineCell && disciplineCell.background)
                || usefulColor(roomCell && roomCell.background)

            lessons.push({
                number: numberCell ? numberCell.text : '',
                time,
                discipline,
                teacher,
                room,
                mark,
            })
        }

        return Object.assign({}, group, { lessons })
    })

    return { courseTitle, course, weekday, date, dateText, groups: groupData }
}

const renderGroups = (groups, accent) => {
    if (!groups.length) {
        return '<div class="tv-empty">Нет данных о группах на этот день</div>'
    }

    return groups.map(group => {
        const lessonsHtml = group.lessons.length
            ? '<ul class="lessons">' + group.lessons.map(lesson => {
                const markStyle = lesson.mark ? ` style="--mark:${lesson.mark}"` : ''
                const markedClass = lesson.mark ? ' is-marked' : ''
                const timeHtml = lesson.time ? `<span class="lesson-time">${escapeHtml(lesson.time)}</span>` : ''
                const teacherHtml = lesson.teacher ? `<div class="lesson-teacher" title="${escapeHtml(lesson.teacher)}">${escapeHtml(lesson.teacher)}</div>` : ''
                const roomHtml = lesson.room ? `<span class="lesson-room">${escapeHtml(lesson.room)}</span>` : ''

                return `<li class="lesson${markedClass}"${markStyle}>`
                    + `<span class="lesson-num">${escapeHtml(lesson.number)}</span>`
                    + '<div class="lesson-info">'
                    + `<div class="lesson-disc" title="${escapeHtml(lesson.discipline)}">${escapeHtml(lesson.discipline)}</div>`
                    + teacherHtml
                    + '</div>'
                    + '<div class="lesson-side">'
                    + timeHtml
                    + roomHtml
                    + '</div>'
                    + '</li>'
            }).join('') + '</ul>'
            : '<div class="group-empty">Занятий нет</div>'

        const teacherHtml = group.teacher
            ? `<div class="group-teacher" title="${escapeHtml(group.teacher)}">${escapeHtml(group.teacher)}</div>`
            : ''

        return `<article class="group" style="--accent:${accent.color};--soft:${accent.soft}">`
            + '<div class="group-head">'
            + `<div class="group-name">${escapeHtml(group.name)}</div>`
            + teacherHtml
            + '</div>'
            + `<div class="group-body${group.lessons.length <= 4 ? ' is-sparse' : ''}">${lessonsHtml}</div>`
            + '</article>'
    }).join('')
}

const runtimeScript = (options) => {
    const nextPage = String(options.nextPage || '').replace(/[^0-9]/g, '')
    const seconds = Number(options.rotateSeconds) > 0 ? Number(options.rotateSeconds) : 15

    return `
    (function () {
        var DESIGN_WIDTH = 1920;
        var DESIGN_HEIGHT = 1080;
        var ROTATE_SECONDS = ${seconds};
        var NEXT_PAGE = '${nextPage}';

        function fitCanvas() {
            var canvas = document.getElementById('tv-canvas');
            if (!canvas) return;
            var scale = Math.min(window.innerWidth / DESIGN_WIDTH, window.innerHeight / DESIGN_HEIGHT);
            canvas.style.transform = 'scale(' + scale + ')';
            canvas.style.left = Math.round((window.innerWidth - DESIGN_WIDTH * scale) / 2) + 'px';
            canvas.style.top = Math.round((window.innerHeight - DESIGN_HEIGHT * scale) / 2) + 'px';
        }

        // Если в карточке слишком много пар, аккуратно уменьшаем шрифт,
        // чтобы весь список поместился без обрезки и без мелкого zoom всей страницы.
        function fitCards() {
            var cards = document.querySelectorAll('.group-body');
            for (var i = 0; i < cards.length; i++) {
                var body = cards[i];
                var size = 13;
                body.style.fontSize = size + 'px';
                var guard = 0;
                while (body.scrollHeight > body.clientHeight + 1 && size > 8 && guard < 40) {
                    size -= 0.5;
                    body.style.fontSize = size + 'px';
                    guard++;
                }
            }
        }

        function updateClock() {
            var clock = document.getElementById('tv-clock');
            if (!clock) return;
            var now = new Date();
            var hh = String(now.getHours()).padStart(2, '0');
            var mm = String(now.getMinutes()).padStart(2, '0');
            clock.textContent = hh + ':' + mm;
        }

        function startCountdown() {
            var node = document.getElementById('tv-countdown');
            if (!node) return;
            var left = ROTATE_SECONDS;
            node.textContent = String(left);
            setInterval(function () {
                left = Math.max(0, left - 1);
                node.textContent = String(left);
            }, 1000);
        }

        function scheduleRefresh() {
            if (!NEXT_PAGE) return;
            var day = new Date().getDay();
            // 0 = воскресенье. В расписании 6 учебных дней, воскресенье показываем как понедельник.
            if (day === 0) day = 1;
            if (day > 6) day = 1;

            var meta = document.createElement('meta');
            meta.setAttribute('http-equiv', 'refresh');
            // /files/... отдаётся статикой и работает для любой страницы,
            // даже если сервер зарегистрировал маршруты не для всех дней.
            meta.setAttribute('content', ROTATE_SECONDS + '; url=/files/' + NEXT_PAGE + '_' + day + '.html');
            (document.head || document.documentElement).appendChild(meta);
        }

        function init() {
            fitCanvas();
            fitCards();
            updateClock();
            startCountdown();
            scheduleRefresh();
            setInterval(updateClock, 1000);
            window.addEventListener('resize', function () {
                fitCanvas();
                fitCards();
            });
        }

        if (document.readyState === 'complete' || document.readyState === 'interactive') {
            setTimeout(init, 0);
        } else {
            document.addEventListener('DOMContentLoaded', init);
        }
    })();
    `
}

const buildPage = (schedule, options, accent) => {
    const groups = schedule.groups || []
    let columnCount
    if (groups.length <= 6) {
        columnCount = groups.length
    } else if (groups.length <= 12) {
        columnCount = Math.ceil(groups.length / 2)
    } else {
        columnCount = Math.ceil(groups.length / 3)
    }
    columnCount = Math.min(6, Math.max(1, columnCount))
    const pageIndex = Math.max(1, Number(options.pageIndex) || 1)
    const pageCount = Math.max(1, Number(options.pageCount) || 1)

    let dots = ''
    if (pageCount > 1) {
        const items = []
        for (let index = 1; index <= pageCount; index++) {
            items.push(`<span class="dot${index === pageIndex ? ' is-active' : ''}"></span>`)
        }
        dots = `<div class="tv-dots">${items.join('')}</div>`
    }

    const courseLabel = schedule.course ? `КУРС ${escapeHtml(schedule.course)}` : 'РАСПИСАНИЕ'
    const subtitle = schedule.courseTitle || 'Расписание учебных занятий'
    const title = [courseLabel, schedule.weekday].filter(Boolean).join(' · ')
    const dayHtml = schedule.weekday ? escapeHtml(schedule.weekday) : 'Расписание'
    const dateHtml = schedule.date ? `<div class="tv-date">${escapeHtml(schedule.date)}</div>` : ''
    const groupCountHtml = groups.length
        ? `<div class="tv-groups-count">${groups.length} групп</div>`
        : ''

    return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<style>
    * { box-sizing: border-box; }

    html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #dce4ef;
        font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Arial, sans-serif;
        color: #0f172a;
        -webkit-font-smoothing: antialiased;
    }

    #tv-canvas {
        position: absolute;
        left: 0;
        top: 0;
        width: 1920px;
        height: 1080px;
        transform-origin: top left;
        display: flex;
        flex-direction: column;
        gap: 16px;
        padding: 24px 30px 20px;
        background:
            radial-gradient(1200px 700px at 12% -10%, rgba(37, 99, 235, 0.10), transparent 60%),
            radial-gradient(1000px 600px at 100% 110%, rgba(124, 58, 237, 0.08), transparent 55%),
            #e9eef6;
    }

    /* ---------- Шапка ---------- */
    .tv-header {
        position: relative;
        flex: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 24px;
        padding: 18px 28px 18px 34px;
        background: #ffffff;
        border: 1px solid #dfe6f0;
        border-radius: 18px;
        box-shadow: 0 10px 26px rgba(15, 23, 42, 0.07);
        overflow: hidden;
    }

    .tv-header::before {
        content: "";
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 9px;
        background: var(--accent);
    }

    .tv-head-left { min-width: 0; }

    .tv-kicker {
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.18em;
        text-transform: uppercase;
        color: #64748b;
    }

    .tv-course {
        margin-top: 4px;
        font-size: 56px;
        line-height: 1;
        font-weight: 800;
        letter-spacing: -0.02em;
        color: var(--accent);
    }

    .tv-subtitle {
        margin-top: 6px;
        font-size: 16px;
        color: #475569;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 900px;
    }

    .tv-head-right {
        flex: none;
        display: flex;
        align-items: center;
        gap: 26px;
        text-align: right;
    }

    .tv-day {
        font-size: 42px;
        line-height: 1.05;
        font-weight: 750;
        color: #0f172a;
    }

    .tv-date {
        margin-top: 2px;
        font-size: 20px;
        color: #64748b;
        font-variant-numeric: tabular-nums;
    }

    .tv-clock-wrap {
        min-width: 132px;
        padding-left: 26px;
        border-left: 1px solid #e2e8f0;
        text-align: right;
    }

    .tv-clock {
        font-size: 34px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: #0f172a;
        letter-spacing: 0.02em;
    }

    .tv-groups-count {
        font-size: 12px;
        color: #94a3b8;
        text-transform: uppercase;
        letter-spacing: 0.08em;
    }

    /* ---------- Сетка групп ---------- */
    .tv-grid {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: repeat(var(--columns, 6), minmax(0, 620px));
        grid-auto-rows: minmax(0, 272px);
        gap: 14px;
        justify-content: center;
        align-content: center;
    }

    .group {
        display: flex;
        flex-direction: column;
        min-height: 0;
        background: #ffffff;
        border: 1px solid #dfe6f0;
        border-radius: 14px;
        box-shadow: 0 3px 10px rgba(15, 23, 42, 0.05);
        overflow: hidden;
    }

    .group-head {
        flex: none;
        padding: 9px 12px 8px;
        background: linear-gradient(180deg, var(--soft) 0%, #ffffff 92%);
        border-bottom: 1px solid #e7edf5;
    }

    .group-name {
        font-size: 19px;
        line-height: 1.1;
        font-weight: 800;
        letter-spacing: -0.01em;
        color: var(--accent);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .group-teacher {
        margin-top: 2px;
        font-size: 11px;
        line-height: 1.25;
        color: #64748b;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .group-body {
        flex: 1;
        min-height: 0;
        padding: 4px 10px 6px;
        overflow: hidden;
        font-size: 13px;
    }

    .group-body.is-sparse {
        display: flex;
        flex-direction: column;
        justify-content: center;
    }

    .lessons {
        list-style: none;
        margin: 0;
        padding: 0;
    }

    .lesson {
        display: grid;
        grid-template-columns: 18px minmax(0, 1fr) auto;
        column-gap: 7px;
        align-items: start;
        padding: 4px 0;
        border-bottom: 1px dashed #e8eef6;
    }

    .lesson:last-child { border-bottom: none; }

    .lesson.is-marked {
        box-shadow: inset 3px 0 0 var(--mark);
        padding-left: 5px;
    }

    .lesson-num {
        font-size: 0.86em;
        font-weight: 700;
        color: var(--accent);
        text-align: center;
        padding-top: 0.08em;
        font-variant-numeric: tabular-nums;
    }

    .lesson-info { min-width: 0; }

    .lesson-disc {
        font-size: 1.02em;
        line-height: 1.18;
        font-weight: 650;
        color: #1e293b;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
    }

    .lesson-teacher {
        margin-top: 1px;
        font-size: 0.82em;
        line-height: 1.2;
        color: #64748b;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .lesson-side {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 2px;
        text-align: right;
    }

    .lesson-time {
        font-size: 0.78em;
        font-weight: 600;
        color: #94a3b8;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .lesson-room {
        font-size: 0.88em;
        line-height: 1.1;
        font-weight: 750;
        color: #0f172a;
        background: #f1f5f9;
        border: 1px solid #dde5ef;
        border-radius: 6px;
        padding: 1px 6px;
        white-space: nowrap;
    }

    .lesson.is-marked .lesson-room {
        background: var(--mark);
        border-color: transparent;
    }

    .group-empty {
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 0.9em;
        color: #94a3b8;
    }

    .tv-empty {
        grid-column: 1 / -1;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 26px;
        color: #64748b;
        background: #ffffff;
        border: 1px dashed #cbd5e1;
        border-radius: 14px;
    }

    /* ---------- Подвал ---------- */
    .tv-footer {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 20px;
        padding: 0 6px;
        color: #64748b;
        font-size: 13px;
    }

    .tv-pages {
        display: flex;
        align-items: center;
        gap: 12px;
    }

    .tv-page-label {
        font-weight: 700;
        color: #475569;
        letter-spacing: 0.04em;
    }

    .tv-dots { display: flex; align-items: center; gap: 6px; }

    .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #c3cedd;
        display: inline-block;
    }

    .dot.is-active {
        background: var(--accent);
        width: 22px;
        border-radius: 4px;
    }

    .tv-rotation {
        display: flex;
        align-items: center;
        gap: 12px;
    }

    .tv-next b {
        color: #334155;
        font-variant-numeric: tabular-nums;
    }

    .tv-progress {
        position: relative;
        width: 170px;
        height: 4px;
        border-radius: 999px;
        background: #cfd9e6;
        overflow: hidden;
        display: inline-block;
    }

    .tv-progress i {
        position: absolute;
        inset: 0 auto 0 0;
        width: 0;
        border-radius: 999px;
        background: var(--accent);
        animation: tv-progress ${Number(options.rotateSeconds) > 0 ? Number(options.rotateSeconds) : 15}s linear forwards;
    }

    @keyframes tv-progress {
        from { width: 0; }
        to { width: 100%; }
    }
</style>
</head>
<body>
<div id="tv-canvas" style="--accent:${accent.color};--columns:${columnCount}">
    <header class="tv-header">
        <div class="tv-head-left">
            <div class="tv-kicker">Расписание занятий</div>
            <div class="tv-course">${courseLabel}</div>
            <div class="tv-subtitle" title="${escapeHtml(subtitle)}">${escapeHtml(subtitle)}</div>
        </div>
        <div class="tv-head-right">
            <div>
                <div class="tv-day">${dayHtml}</div>
                ${dateHtml}
            </div>
            <div class="tv-clock-wrap">
                <div class="tv-clock" id="tv-clock">--:--</div>
                ${groupCountHtml}
            </div>
        </div>
    </header>

    <main class="tv-grid">
        ${renderGroups(groups, accent)}
    </main>

    <footer class="tv-footer">
        <div class="tv-pages">
            <span class="tv-page-label">${courseLabel}</span>
            ${dots}
        </div>
        <div class="tv-rotation">
            <span class="tv-next">Следующая страница через <b id="tv-countdown">${Number(options.rotateSeconds) > 0 ? Number(options.rotateSeconds) : 15}</b> с</span>
            <span class="tv-progress"><i></i></span>
        </div>
    </footer>
</div>
<script>${runtimeScript(options)}</script>
</body>
</html>`
}

// Превращает стандартную HTML-таблицу xlsx2html в ТВ-страницу одного курса.
module.exports.renderTvPage = (sourceHtml, options = {}) => {
    if (!sourceHtml || typeof sourceHtml !== 'string') return sourceHtml

    let matrix
    try {
        matrix = parseTableMatrix(sourceHtml)
    } catch (error) {
        console.error('Не удалось разобрать ТВ-страницу:', error)
        return sourceHtml
    }

    if (!matrix || !matrix.length) return sourceHtml

    const schedule = extractSchedule(matrix)
    if (!schedule.groups.length) {
        console.error('ТВ-страница: не найдено ни одной группы, оставляю исходную таблицу')
        return sourceHtml
    }

    const accent = ACCENTS[schedule.course] || DEFAULT_ACCENT
    return buildPage(schedule, options, accent)
}

const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

// Приводит имя папки к виду, с которым нормально работают все программы.
// Windows/Win32 не умеет открывать пути, где компонент оканчивается на точку
// или пробел: Node (через \\?\ путь) создаёт такую папку, а Python/openpyxl
// потом её не находит. Именно из-за этого падала конвертация "Андреев А.О.".
function safeName(name) {
    let safe = String(name)
    // Запрещённые в Windows символы + управляющие символы
    safe = safe.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    // Точки и пробелы в конце имени недопустимы
    safe = safe.replace(/[. ]+$/g, "")
    // Зарезервированные имена устройств
    if (RESERVED_NAMES.test(safe)) safe = "_" + safe
    return safe || "_"
}

module.exports.safeName = safeName

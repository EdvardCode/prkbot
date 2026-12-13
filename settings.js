var fs = require("fs");
var path = require("path");

const settingsPath = path.join(__dirname, "files", "settings.json");

const load = () => {
    try {
        if (!fs.existsSync(settingsPath)) return {};
        const raw = fs.readFileSync(settingsPath, "utf8");
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        console.error("Не удалось прочитать files/settings.json:", e.message);
        return {};
    }
};

var settings = load();

const save = () => {
    try {
        if (!fs.existsSync(path.dirname(settingsPath))) {
            fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
        }
        fs.writeFileSync(settingsPath, JSON.stringify(settings));
    } catch (e) {
        console.error("Не удалось сохранить files/settings.json:", e.message);
    }
};

module.exports.set = (id, val) => {
    settings[id] = val;
    save();
};

module.exports.get = (id, def) => {
    if (!settings[id]) return def;
    return settings[id];
};
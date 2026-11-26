const express = require('express');
const app = express();
const fs = require("fs")
const path = require('path');

const courcesDir = path.join(__dirname, '..', 'files', 'temp', 'cources');

// Статика для любых сгенерированных файлов (html/xlsx).
app.use('/files', express.static(courcesDir));

// 0 = воскресенье. В расписании 6 учебных дней, воскресенье показываем как понедельник.
function todayIndex() {
  const day = new Date().getDay();
  if (day === 0 || day > 6) return 1;
  return day;
}

// Главная страница сразу открывает сегодняшний день первого курса.
app.get('/', (req, res) => {
  const todayFile = path.join(courcesDir, '1_' + todayIndex() + '.html');
  const fallbackFile = path.join(courcesDir, '1_1.html');
  res.sendFile(fs.existsSync(todayFile) ? todayFile : fallbackFile);
});

// Любая страница вида /1_1, /2_6 и т.д. отдаётся напрямую из папки,
// поэтому новые страницы работают без перезапуска сервера.
app.get('/:page', (req, res, next) => {
  const page = req.params.page;
  if (!/^\d+_\d+$/.test(page)) return next();

  const filePath = path.join(courcesDir, page + '.html');
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Страница расписания не найдена');
  }
  res.sendFile(filePath);
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Server is listening on port ${PORT}`);
});

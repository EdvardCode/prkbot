const { exec } = require('child_process');
const os = require('os');
const path = require('path');

module.exports = async (xlsxfilepath, outfile) => {
    return new Promise((resolve, reject) => {
        const pythonScriptPath = path.resolve(__dirname, "python", "run_xlsx2html.py");
        // Абсолютные пути: не зависим от рабочей директории процесса
        const inputPath = path.resolve(xlsxfilepath);
        const outputPath = path.resolve(outfile);

        const pythonCommand = os.platform() === 'win32' ? 'python' : 'python3';
        const command = `"${pythonCommand}" -X utf8 "${pythonScriptPath}" "${inputPath}" "${outputPath}"`;

        exec(command, { maxBuffer: 1024 * 1024 * 64 }, (error, stdout, stderr) => {
            if (error) {
                console.error(`Ошибка выполнения скрипта: ${error}`);
                if (stderr) console.error(stderr);
                reject(error);
                return;
            }
            resolve(stdout);
        });
    });
}

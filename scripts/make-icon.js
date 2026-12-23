// Draws build/icon.png with the app's own canvas engine, so no image editor is needed.
import { app, BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('about:blank');
  const url = await win.webContents.executeJavaScript(`(() => {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#0f1b33'; g.beginPath(); g.roundRect(16, 80, 480, 352, 56); g.fill();
    g.save(); g.clip();
    g.fillStyle = '#2f5d9b'; g.beginPath(); g.moveTo(330, 80); g.lineTo(496, 80); g.lineTo(496, 432); g.lineTo(230, 432); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(372, 226, 56, 0, 7); g.fill();
    g.beginPath(); g.ellipse(372, 432, 104, 128, 0, Math.PI, 0); g.fill();
    g.restore();
    g.fillStyle = '#f2b134'; g.fillRect(64, 176, 150, 34); g.fillRect(64, 234, 110, 34);
    return c.toDataURL('image/png');
  })()`);
  writeFileSync('build/icon.png', Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});

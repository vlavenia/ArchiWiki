# ArchiMate Viewer — Node.js

Web app untuk menampilkan diagram ArchiMate langsung dari GitHub secara otomatis.

## 🚀 Cara Menjalankan

### 1. Install dependencies
```bash
npm install
```

### 2. Jalankan server
```bash
npm start
```

### 3. Buka browser
```
http://localhost:3000
```

---

## ⚙️ Konfigurasi

Edit `server.js` untuk mengubah repo GitHub:

```javascript
const GITHUB_CONFIG = {
  owner: 'vlavenia',           // GitHub username
  repo: 'testingArchiPKG',    // Nama repository
  branch: 'master',           // Branch
  diagramsPath: 'model/diagrams',  // Folder diagram XML
  exportsPath: 'exports'      // Folder gambar PNG
};
```

---

## 🔄 Auto-update dari GitHub

Setiap kali Anda klik **"Refresh dari GitHub"**, aplikasi akan:
1. Fetch XML diagram terbaru dari GitHub
2. Fetch nama elemen dari file XML individual
3. Re-render diagram secara otomatis

Tidak perlu restart server!

---

## 📁 Struktur Project

```
archimate-viewer/
├── server.js          ← Express server (proxy GitHub API)
├── package.json
└── public/
    └── index.html     ← Frontend viewer
```

---

## 🛠️ API Endpoints

| Endpoint | Deskripsi |
|----------|-----------|
| `GET /api/diagrams` | Daftar semua diagram XML di GitHub |
| `GET /api/diagram?url=...` | Ambil isi XML dari URL tertentu |
| `GET /api/exports` | Daftar gambar PNG di folder exports |
| `GET /api/image-proxy?url=...` | Proxy gambar dari GitHub |
| `GET /api/repo-info` | Info repo & last commit |

---

## 🌐 Deploy ke Production

Bisa deploy ke:
- **Railway**: `railway up`
- **Heroku**: `git push heroku main`  
- **Vercel**: gunakan `vercel.json` dengan rewrites
- **VPS**: dengan `pm2 start server.js`

/* eslint-env node */
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import fs from 'fs'
import { google } from 'googleapis'
import open from 'open'
import dotenv from 'dotenv'
dotenv.config()

const oAuth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI,
)
const app = express()
const port = 3000

app.use(cors())
app.use(express.json())

// =======================
// CONFIG MULTER
// =======================
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname),
})

const upload = multer({ storage })

// Load token jika ada
if (fs.existsSync('token.json')) {
  const token = JSON.parse(fs.readFileSync('token.json'))
  oAuth2Client.setCredentials(token)
}

// =======================
// AUTH ROUTE
// =======================
app.get('/auth/google', async (req, res) => {
  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/drive'],
  })

  await open(authUrl)
  res.send('Browser terbuka. Silakan login Google.')
})

// =======================
// CALLBACK
// =======================
app.get('/auth/google/callback', async (req, res) => {
  const { code } = req.query

  const { tokens } = await oAuth2Client.getToken(code)
  oAuth2Client.setCredentials(tokens)

  fs.writeFileSync('token.json', JSON.stringify(tokens))

  res.send('Autentikasi berhasil! Silakan kembali ke aplikasi.')
})

// =======================
// UPLOAD ROUTE
// =======================
function formatNamaBulan(bulanAngka) {
  const daftarBulan = [
    'Januari',
    'Februari',
    'Maret',
    'April',
    'Mei',
    'Juni',
    'Juli',
    'Agustus',
    'September',
    'Oktober',
    'November',
    'Desember',
  ]

  const index = parseInt(bulanAngka) - 1

  if (index < 0 || index > 11) return bulanAngka

  return `${String(bulanAngka).padStart(2, '0')} - ${daftarBulan[index]}`
}
async function getOrCreateFolder(drive, name, parentId) {
  const query = `
    mimeType='application/vnd.google-apps.folder'
    and name='${name}'
    and '${parentId}' in parents
    and trashed=false
  `

  const res = await drive.files.list({
    q: query,
    fields: 'files(id, name)',
  })

  if (res.data.files.length > 0) {
    return res.data.files[0].id
  }

  const folder = await drive.files.create({
    resource: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id',
  })

  return folder.data.id
}
app.post('/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'File tidak ditemukan' })
    }

    const { tahun, bulan } = req.body
    const namaBulan = formatNamaBulan(bulan)

    if (!tahun || !bulan) {
      return res.status(400).json({ success: false, message: 'Tahun dan bulan wajib dipilih' })
    }

    const drive = google.drive({
      version: 'v3',
      auth: oAuth2Client,
    })

    const FOLDER_INDUK = '1DOTBy27I56ETFtlITAAfLtHYzXGCgfg9'

    // 1️⃣ Cek / buat folder tahun
    const folderTahunId = await getOrCreateFolder(drive, tahun, FOLDER_INDUK)

    // 2️⃣ Cek / buat folder bulan
    const folderBulanId = await getOrCreateFolder(drive, namaBulan, folderTahunId)
    // 3️⃣ Upload file ke folder bulan
    const fileMetadata = {
      name: req.file.originalname,
      parents: [folderBulanId],
    }

    const media = {
      mimeType: req.file.mimetype,
      body: fs.createReadStream(req.file.path),
    }

    const response = await drive.files.create({
      resource: fileMetadata,
      media,
      fields: 'id, webViewLink, webContentLink',
    })

    fs.unlinkSync(req.file.path)

    res.json({
      success: true,
      fileId: response.data.id,
      webViewLink: response.data.webViewLink,
      webContentLink: response.data.webContentLink,
    })
  } catch (error) {
    console.error('ERROR UPLOAD:', error)

    res.status(500).json({
      success: false,
      message: error.message,
    })
  }
})

// =======================
// DELETE ROUTE
// =======================
app.delete('/delete/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params

    const drive = google.drive({
      version: 'v3',
      auth: oAuth2Client, // 🔥 pakai OAuth yang sama dengan upload
    })

    await drive.files.delete({
      fileId: fileId,
      supportsAllDrives: true,
    })

    res.status(200).json({ success: true })
  } catch (error) {
    console.error('DELETE BACKEND ERROR:', error)

    res.status(500).json({
      error: error.message,
    })
  }
})

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`)
})

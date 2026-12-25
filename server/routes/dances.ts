import { Router } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { createJob, getJob } from '../jobs.ts'
import { isValidYoutubeUrl, processJob, ensureDataDir } from '../processing.ts'
import { getAllDances, getDance, deleteDance, getSessionsByDance } from '../db.ts'
import { removeSessionFiles, sendMedia } from '../files.ts'

const router = Router()

// Process a new dance from YouTube URL
router.post('/process', (req, res) => {
  const { youtubeUrl } = req.body as { youtubeUrl?: string }

  if (!youtubeUrl || typeof youtubeUrl !== 'string') {
    res.status(400).json({ error: 'Missing required field: youtubeUrl' })
    return
  }

  if (!isValidYoutubeUrl(youtubeUrl)) {
    res.status(400).json({ error: 'Invalid YouTube URL. Please provide a valid youtube.com or youtu.be link.' })
    return
  }

  ensureDataDir()
  const job = createJob(youtubeUrl)

  // Start processing in background (non-blocking)
  processJob(job).catch(() => {
    // Error is already captured in the job via updateJob
  })

  res.status(202).json({
    jobId: job.id,
    status: job.status,
    message: 'Processing started. Use GET /api/dances/jobs/:id to track progress.',
  })
})

// Get job status
router.get('/jobs/:id', (req, res) => {
  const job = getJob(req.params.id)

  if (!job) {
    res.status(404).json({ error: 'Job not found' })
    return
  }

  res.json({
    id: job.id,
    youtubeUrl: job.youtubeUrl,
    status: job.status,
    progress: job.progress,
    metadata: job.metadata,
    error: job.error || null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  })
})

// List all dances
router.get('/', (_req, res) => {
  const dances = getAllDances()
  res.json(dances)
})

// Get single dance
router.get('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) {
    res.status(400).json({ error: 'Invalid dance ID' })
    return
  }

  const dance = getDance(id)
  if (!dance) {
    res.status(404).json({ error: 'Dance not found' })
    return
  }

  res.json(dance)
})

// Serve dance video file with Range request support
router.get('/:id/video', (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) { res.status(400).json({ error: 'Invalid dance ID' }); return }

  const dance = getDance(id)
  if (!dance) { res.status(404).json({ error: 'Dance not found' }); return }
  if (!dance.videoPath || !fs.existsSync(dance.videoPath)) {
    res.status(404).json({ error: 'Video file not found' }); return
  }

  sendMedia(res, dance.videoPath, 'video/mp4')
})

// Serve dance audio file with Range request support
router.get('/:id/audio', (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) { res.status(400).json({ error: 'Invalid dance ID' }); return }

  const dance = getDance(id)
  if (!dance) { res.status(404).json({ error: 'Dance not found' }); return }
  if (!dance.audioPath || !fs.existsSync(dance.audioPath)) {
    res.status(404).json({ error: 'Audio file not found' }); return
  }

  sendMedia(res, dance.audioPath, 'audio/mpeg')
})

// Serve dance pose data JSON
router.get('/:id/poses', (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) { res.status(400).json({ error: 'Invalid dance ID' }); return }

  const dance = getDance(id)
  if (!dance) { res.status(404).json({ error: 'Dance not found' }); return }
  if (!dance.poseDataPath || !fs.existsSync(dance.poseDataPath)) {
    res.status(404).json({ error: 'Pose data not found' }); return
  }

  res.setHeader('Content-Type', 'application/json')
  fs.createReadStream(dance.poseDataPath).pipe(res)
})

// Serve dance thumbnail image
router.get('/:id/thumbnail', (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) { res.status(400).json({ error: 'Invalid dance ID' }); return }

  const dance = getDance(id)
  if (!dance) { res.status(404).json({ error: 'Dance not found' }); return }
  if (!dance.thumbnailPath || !fs.existsSync(dance.thumbnailPath)) {
    res.status(404).json({ error: 'Thumbnail not found' }); return
  }

  res.setHeader('Content-Type', 'image/jpeg')
  fs.createReadStream(dance.thumbnailPath).pipe(res)
})

// Delete dance and associated files
router.delete('/:id', (req, res) => {
  const id = parseInt(req.params.id, 10)
  if (isNaN(id)) {
    res.status(400).json({ error: 'Invalid dance ID' })
    return
  }

  const dance = getDance(id)
  if (!dance) {
    res.status(404).json({ error: 'Dance not found' })
    return
  }

  // Remove associated files
  const filePaths = [dance.videoPath, dance.audioPath, dance.poseDataPath, dance.thumbnailPath]
  for (const filePath of filePaths) {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
    }
  }

  // Remove the dance directory if it exists and is empty
  if (dance.videoPath) {
    const dir = path.dirname(dance.videoPath)
    try {
      fs.rmdirSync(dir)
    } catch {
      // Directory not empty or doesn't exist — that's fine
    }
  }

  // The database cascades to this dance's sessions, so their recordings must go too
  for (const session of getSessionsByDance(id)) removeSessionFiles(session)

  deleteDance(id)
  res.status(204).send()
})

export default router
